use async_trait::async_trait;
use serde_json::json;

use crate::ai::{LlmProvider, LlmRequest, LlmResponse, ProviderHealth};
use crate::error::AppResult;

/// Zero-setup offline Demo Provider so the entire Lesson Studio, teaching loop,
/// and automated test suites work cleanly without external keys or CLIs.
pub struct MockDemoProvider;

#[async_trait]
impl LlmProvider for MockDemoProvider {
    fn id(&self) -> &str {
        "mock_demo"
    }

    async fn complete(&self, req: LlmRequest) -> AppResult<LlmResponse> {
        let user_prompt = req
            .messages
            .last()
            .map(|m| m.content.as_str())
            .unwrap_or("Core Concepts");

        // Extract lesson topic hint from prompt if available
        let focus_topic = user_prompt
            .lines()
            .find(|l| l.starts_with("LESSON_TITLE:"))
            .map(|l| l.trim_start_matches("LESSON_TITLE:").trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("Core Mechanisms");

        let source_file = user_prompt
            .lines()
            .find(|l| l.starts_with("PRIMARY_SOURCE_FILE:"))
            .map(|l| l.trim_start_matches("PRIMARY_SOURCE_FILE:").trim())
            .filter(|s| !s.is_empty());

        let source_asset_id = user_prompt
            .lines()
            .find(|l| l.starts_with("PRIMARY_SOURCE_ASSET_ID:"))
            .map(|l| l.trim_start_matches("PRIMARY_SOURCE_ASSET_ID:").trim())
            .filter(|s| !s.is_empty());

        let build_ref = |page: i64| -> serde_json::Value {
            if let (Some(fname), Some(aid)) = (source_file, source_asset_id) {
                json!({
                    "kind": "vault_asset",
                    "label": format!("{fname} (Page {page})"),
                    "assetId": aid,
                    "pageNumber": page
                })
            } else {
                json!({
                    "kind": "external_url",
                    "label": "OpenStax Physics Reference",
                    "url": "https://openstax.org/subjects/science"
                })
            }
        };

        let structured = json!({
            "lessonSummary": format!("Structured Feynman lesson on {focus_topic} calibrated for strict mark-scheme clarity."),
            "concepts": [
                {
                    "title": format!("Foundations of {focus_topic}"),
                    "teachingGoal": "Explain the underlying physical mechanism in plain language and state the core relationship accurately.",
                    "slides": [
                        {
                            "title": format!("Why {focus_topic} Happens"),
                            "steps": [
                                "Identify the two interacting quantities or components in the system.",
                                "Trace how changing one variable causes a direct, predictable response.",
                                "Distinguish between a vague description and a precise causal statement."
                            ],
                            "diagramCaption": "System interaction model (step-reveal overview)",
                            "narrationScript": format!("Welcome to {focus_topic}. Before jumping into equations, let's build clear intuition for what physically happens when the system evolves step by step."),
                            "references": [build_ref(1)]
                        },
                        {
                            "title": "Conditions & Limiting Cases",
                            "steps": [
                                "Check what assumptions must hold for the standard model to apply.",
                                "Predict the boundary case where the effect reaches a maximum or cancels completely."
                            ],
                            "diagramCaption": "Boundary condition comparison",
                            "narrationScript": "Always test an explanation at its extremes. Checking the boundary cases immediately exposes hidden assumptions.",
                            "references": [build_ref(2)]
                        }
                    ],
                    "studentPromptContext": format!("Act as a curious student learning {focus_topic}. Challenge vague wording and ask 'why' when steps are skipped."),
                    "mentorPromptContext": "Provide Socratic guidance without ever revealing mark-scheme formulas or exact missing marking criteria.",
                    "questionBank": [
                        {
                            "prompt": format!("In your own words, explain the core principle behind {focus_topic} and state the key condition required for it to occur."),
                            "marks": 3,
                            "sourceLabel": source_file.unwrap_or("Practice Bank Q1"),
                            "criteria": [
                                "Identifies the interacting components or quantities accurately",
                                "States the exact causal mechanism linking them",
                                "Specifies the required physical condition without hand-waving"
                            ]
                        }
                    ]
                },
                {
                    "title": format!("Quantitative Conditions in {focus_topic}"),
                    "teachingGoal": "Connect the qualitative intuition to precise quantitative conditions and explain what happens when parameters shift.",
                    "slides": [
                        {
                            "title": "From Intuition to Exact Conditions",
                            "steps": [
                                "Translate the visual geometry into a clean mathematical condition.",
                                "Track units and proportionality so every symbol has a physical meaning.",
                                "Verify how doubling or halving an input alters the observed outcome."
                            ],
                            "diagramCaption": "Quantitative parameter sensitivity",
                            "narrationScript": "Now let's connect the visual picture directly to the exact quantitative condition that examiners look for.",
                            "references": [build_ref(2)]
                        }
                    ],
                    "studentPromptContext": format!("Ask how the measurable outcome in {focus_topic} changes when key parameters are adjusted, and probe any skipped algebraic reasoning."),
                    "mentorPromptContext": "Prompt the learner to sketch the relationship on the whiteboard first. Keep all unexplained marking criteria strictly hidden.",
                    "questionBank": [
                        {
                            "prompt": format!("A student says '{focus_topic} just happens when things are slightly different.' Explain precisely what quantitative condition must be met and why."),
                            "marks": 4,
                            "sourceLabel": source_file.unwrap_or("Exam Style Q2"),
                            "criteria": [
                                "Rejects vague phrasing with the exact condition",
                                "Links the condition to the resulting phase or structural alignment",
                                "Explains how the net measurable outcome arises",
                                "Applies the condition cleanly to predict a concrete change"
                            ]
                        }
                    ]
                },
                {
                    "title": format!("Exam Applications & Edge Cases of {focus_topic}"),
                    "teachingGoal": "Apply the model to an unfamiliar scenario and diagnose common student misconceptions clearly.",
                    "slides": [
                        {
                            "title": "Spotting Common Misconceptions",
                            "steps": [
                                "Compare the textbook setup against a modified real-world or exam scenario.",
                                "Identify which quantities remain conserved and which change.",
                                "Structure a concise, mark-dense explanation with zero filler."
                            ],
                            "diagramCaption": "Misconception diagnostic checklist",
                            "narrationScript": "Finally, let's stress-test your understanding against classic exam traps so you can explain the concept concisely under timed conditions.",
                            "references": [build_ref(3)]
                        }
                    ],
                    "studentPromptContext": format!("Present a slightly twisted exam scenario on {focus_topic} and test whether the learner can explain it clearly without jargon."),
                    "mentorPromptContext": "Reward concise full-mark answers with Brilliant (!!); guide incomplete answers back to first principles without spoiling missed criteria.",
                    "questionBank": [
                        {
                            "prompt": format!("Suppose the setup in {focus_topic} is modified in an experiment. Predict what changes, what stays constant, and explain your reasoning clearly."),
                            "marks": 3,
                            "sourceLabel": source_file.unwrap_or("Past Paper Style Q3"),
                            "criteria": [
                                "Correctly identifies which variable stays constant",
                                "Correctly predicts the directional change in the outcome",
                                "Justifies the prediction using the governing principle"
                            ]
                        }
                    ]
                }
            ]
        });

        let text = serde_json::to_string_pretty(&structured)?;
        Ok(LlmResponse {
            text,
            parsed_json: Some(structured),
            provider_id: "mock_demo".into(),
            model: Some("explainee-offline-demo-v1".into()),
            session_id: req.session_id,
        })
    }

    async fn health_check(&self) -> AppResult<ProviderHealth> {
        Ok(ProviderHealth {
            ok: true,
            provider_id: "mock_demo".into(),
            latency_ms: 1,
            summary: "Ready (Offline Demo)".into(),
            detail: Some(
                "Zero-setup deterministic provider active. Switch to Tier 1–3 anytime in Settings."
                    .into(),
            ),
        })
    }
}
