use std::io::{Cursor, Read};
use std::path::Path;

use lopdf::Document as PdfDocument;
use quick_xml::events::Event;
use quick_xml::Reader;
use zip::ZipArchive;

use crate::error::{AppError, AppResult};
use crate::models::ContextPageExcerpt;

pub const VALID_ASSET_KINDS: &[&str] = &["document", "slides", "past_paper", "image", "notes"];

pub fn validate_asset_kind(kind: &str) -> AppResult<&str> {
    if VALID_ASSET_KINDS.contains(&kind) {
        Ok(kind)
    } else {
        Err(AppError::Validation(format!(
            "Invalid asset_kind '{kind}'. Expected one of: {}",
            VALID_ASSET_KINDS.join(", ")
        )))
    }
}

pub fn detect_mime_and_default_kind(filename: &str) -> (&'static str, &'static str) {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let lower_name = filename.to_ascii_lowercase();

    match ext.as_str() {
        "pdf" => {
            if lower_name.contains("exam")
                || lower_name.contains("paper")
                || lower_name.contains("mark")
                || lower_name.contains("test")
            {
                ("application/pdf", "past_paper")
            } else if lower_name.contains("slide") || lower_name.contains("deck") {
                ("application/pdf", "slides")
            } else {
                ("application/pdf", "document")
            }
        }
        "pptx" => (
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "slides",
        ),
        "docx" => (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "document",
        ),
        "md" | "markdown" => ("text/markdown", "notes"),
        "txt" | "csv" | "json" => ("text/plain", "notes"),
        "png" => ("image/png", "image"),
        "jpg" | "jpeg" => ("image/jpeg", "image"),
        "webp" => ("image/webp", "image"),
        "gif" => ("image/gif", "image"),
        _ => ("application/octet-stream", "document"),
    }
}

pub fn sanitize_filename(filename: &str) -> String {
    let base = Path::new(filename)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("context_file");

    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();

    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        "context_file".to_string()
    } else {
        trimmed.chars().take(96).collect()
    }
}

pub fn save_asset_bytes(
    app_data_dir: &Path,
    course_id: &str,
    asset_id: &str,
    filename: &str,
    bytes: &[u8],
) -> AppResult<String> {
    let safe_name = sanitize_filename(filename);
    let rel_path = format!("assets/{course_id}/{asset_id}_{safe_name}");
    let full_path = app_data_dir.join(&rel_path);
    if let Some(parent) = full_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&full_path, bytes)?;
    Ok(rel_path)
}

pub fn extract_context_pages(
    filename: &str,
    mime_type: &str,
    bytes: &[u8],
) -> (Option<i64>, Vec<ContextPageExcerpt>) {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if mime_type == "application/pdf" || ext == "pdf" {
        return extract_pdf(bytes);
    }
    if ext == "pptx" {
        return extract_pptx(bytes);
    }
    if ext == "docx" {
        return extract_docx(bytes);
    }
    if mime_type.starts_with("text/") || matches!(ext.as_str(), "md" | "markdown" | "txt" | "csv" | "json") {
        let text = String::from_utf8_lossy(bytes).trim().to_string();
        if text.is_empty() {
            return (Some(1), vec![]);
        }
        return (
            Some(1),
            vec![ContextPageExcerpt {
                page_number: 1,
                label: "Document".into(),
                text,
            }],
        );
    }
    if mime_type.starts_with("image/") {
        return (Some(1), vec![]);
    }

    (None, vec![])
}

fn normalize_whitespace(raw: &str) -> String {
    raw.lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn extract_pdf(bytes: &[u8]) -> (Option<i64>, Vec<ContextPageExcerpt>) {
    let Ok(doc) = PdfDocument::load_mem(bytes) else {
        return (None, vec![]);
    };

    let pages_map = doc.get_pages();
    let total_pages = pages_map.len() as i64;
    let mut page_numbers: Vec<u32> = pages_map.keys().copied().collect();
    page_numbers.sort_unstable();

    let mut excerpts = Vec::new();
    for page_num in page_numbers {
        if let Ok(raw_text) = doc.extract_text(&[page_num]) {
            let cleaned = normalize_whitespace(&raw_text);
            if !cleaned.is_empty() {
                excerpts.push(ContextPageExcerpt {
                    page_number: page_num as i64,
                    label: format!("Page {page_num}"),
                    text: cleaned,
                });
            }
        }
    }

    (Some(total_pages.max(1)), excerpts)
}

fn parse_slide_number(entry_name: &str) -> Option<u32> {
    let stem = entry_name
        .strip_prefix("ppt/slides/slide")?
        .strip_suffix(".xml")?;
    stem.parse::<u32>().ok()
}

fn extract_xml_text_nodes(xml: &str, text_tag: &[u8], break_tag: &[u8]) -> String {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut in_text = false;
    let mut current_line = String::new();
    let mut lines: Vec<String> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                if e.name().as_ref() == text_tag {
                    in_text = true;
                }
            }
            Ok(Event::End(ref e)) => {
                if e.name().as_ref() == text_tag {
                    in_text = false;
                } else if e.name().as_ref() == break_tag {
                    let trimmed = current_line.trim().to_string();
                    if !trimmed.is_empty() {
                        lines.push(trimmed);
                    }
                    current_line.clear();
                }
            }
            Ok(Event::Text(e)) if in_text => {
                if let Ok(decoded) = e.unescape() {
                    current_line.push_str(&decoded);
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    let tail = current_line.trim().to_string();
    if !tail.is_empty() {
        lines.push(tail);
    }

    lines.join("\n")
}

fn extract_pptx(bytes: &[u8]) -> (Option<i64>, Vec<ContextPageExcerpt>) {
    let Ok(mut archive) = ZipArchive::new(Cursor::new(bytes)) else {
        return (None, vec![]);
    };

    let mut slide_entries: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(file) = archive.by_index(i) {
            let name = file.name().to_string();
            if let Some(slide_num) = parse_slide_number(&name) {
                slide_entries.push((slide_num, name));
            }
        }
    }
    slide_entries.sort_by_key(|(num, _)| *num);

    let slide_count = slide_entries.len() as i64;
    let mut excerpts = Vec::new();

    for (slide_num, entry_name) in slide_entries {
        if let Ok(mut file) = archive.by_name(&entry_name) {
            let mut xml = String::new();
            if file.read_to_string(&mut xml).is_ok() {
                let text = normalize_whitespace(&extract_xml_text_nodes(&xml, b"a:t", b"a:p"));
                if !text.is_empty() {
                    excerpts.push(ContextPageExcerpt {
                        page_number: slide_num as i64,
                        label: format!("Slide {slide_num}"),
                        text,
                    });
                }
            }
        }
    }

    (
        if slide_count > 0 { Some(slide_count) } else { None },
        excerpts,
    )
}

fn extract_docx(bytes: &[u8]) -> (Option<i64>, Vec<ContextPageExcerpt>) {
    let Ok(mut archive) = ZipArchive::new(Cursor::new(bytes)) else {
        return (None, vec![]);
    };

    let Ok(mut file) = archive.by_name("word/document.xml") else {
        return (None, vec![]);
    };

    let mut xml = String::new();
    if file.read_to_string(&mut xml).is_err() {
        return (None, vec![]);
    }

    let text = normalize_whitespace(&extract_xml_text_nodes(&xml, b"w:t", b"w:p"));
    if text.is_empty() {
        return (Some(1), vec![]);
    }

    (
        Some(1),
        vec![ContextPageExcerpt {
            page_number: 1,
            label: "Document".into(),
            text,
        }],
    )
}

pub fn build_excerpt_preview(pages: &[ContextPageExcerpt], mime_type: &str) -> String {
    if let Some(first) = pages.first() {
        let one_line = first.text.replace('\n', " ");
        let trimmed: String = one_line.chars().take(140).collect();
        if one_line.chars().count() > 140 {
            format!("{trimmed}...")
        } else {
            trimmed
        }
    } else if mime_type.starts_with("image/") {
        "Image asset ready for multimodal vision context".into()
    } else {
        "Indexed binary document".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn make_zip_bytes(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let options = SimpleFileOptions::default();
            for (name, content) in entries {
                zip.start_file(*name, options).unwrap();
                zip.write_all(content.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn extracts_markdown_and_detects_past_papers() {
        let (mime, kind) = detect_mime_and_default_kind("AQA_Physics_Past_Paper_2024.pdf");
        assert_eq!(mime, "application/pdf");
        assert_eq!(kind, "past_paper");

        let (pages_count, pages) =
            extract_context_pages("notes.md", "text/markdown", b"# Superposition\nWaves add.");
        assert_eq!(pages_count, Some(1));
        assert_eq!(pages.len(), 1);
        assert!(pages[0].text.contains("Superposition"));
    }

    #[test]
    fn extracts_pptx_slides_in_order() {
        let pptx = make_zip_bytes(&[
            (
                "ppt/slides/slide2.xml",
                r#"<p:sld><a:p><a:r><a:t>Destructive interference</a:t></a:r></a:p></p:sld>"#,
            ),
            (
                "ppt/slides/slide1.xml",
                r#"<p:sld><a:p><a:r><a:t>Principle of superposition</a:t></a:r></a:p></p:sld>"#,
            ),
        ]);

        let (count, pages) = extract_context_pages("waves.pptx", "", &pptx);
        assert_eq!(count, Some(2));
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[0].page_number, 1);
        assert_eq!(pages[0].text, "Principle of superposition");
        assert_eq!(pages[1].page_number, 2);
        assert_eq!(pages[1].text, "Destructive interference");
    }

    #[test]
    fn extracts_docx_paragraphs() {
        let docx = make_zip_bytes(&[(
            "word/document.xml",
            r#"<w:document><w:body><w:p><w:r><w:t>First paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>"#,
        )]);

        let (count, pages) = extract_context_pages("syllabus.docx", "", &docx);
        assert_eq!(count, Some(1));
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].text, "First paragraph\nSecond paragraph");
    }
}
