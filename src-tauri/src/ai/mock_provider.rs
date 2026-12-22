use async_trait::async_trait;
use serde_json::json;

use crate::ai::{LlmProvider, LlmRequest, LlmResponse, ProviderHealth};
use crate::error::AppResult;

/// Zero-setup offline Demo Provider so the entire Lesson Studio, interactive visual
/// explainer player, teaching loop, and automated test suites work cleanly without
/// external keys or CLIs.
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

        let concept_1_slide_1 = json!({
            "title": format!("How {focus_topic} Emerges Step by Step"),
            "subtitle": "Trace the causal chain from source excitation to observable pattern.",
            "keyTakeaway": format!("{focus_topic} arises when coherent contributions travel different paths and combine according to their relative phase at the detector."),
            "visual": {
                "kind": "mechanism",
                "caption": format!("Causal mechanism model — {focus_topic}"),
                "nodes": [
                    {
                        "id": "n-source",
                        "label": "Coherent Input",
                        "sublabel": "Stage 01",
                        "detail": "Waves or system inputs start with a fixed, stable relationship so comparisons downstream remain meaningful.",
                        "x": 16,
                        "y": 50,
                        "tone": "primary"
                    },
                    {
                        "id": "n-split",
                        "label": "Geometry / Aperture",
                        "sublabel": "Stage 02",
                        "detail": "The physical geometry introduces a controlled path or parameter difference between neighbouring contributions.",
                        "x": 40,
                        "y": 28,
                        "tone": "accent"
                    },
                    {
                        "id": "n-phase",
                        "label": "Phase Alignment",
                        "sublabel": "Stage 03",
                        "detail": "Path difference converts directly into a phase offset. Whole-cycle offsets align peaks; half-cycle offsets cancel.",
                        "x": 63,
                        "y": 68,
                        "tone": "caution"
                    },
                    {
                        "id": "n-pattern",
                        "label": "Observed Output",
                        "sublabel": "Stage 04",
                        "detail": "Superposition produces sharp, measurable maxima and minima rather than a uniform blur.",
                        "x": 85,
                        "y": 46,
                        "tone": "positive"
                    }
                ],
                "edges": [
                    { "id": "e1", "from": "n-source", "to": "n-split", "label": "enters", "animated": true },
                    { "id": "e2", "from": "n-split", "to": "n-phase", "label": "path Δx", "animated": true },
                    { "id": "e3", "from": "n-phase", "to": "n-pattern", "label": "superposes", "animated": true }
                ]
            },
            "beats": [
                {
                    "id": "b1",
                    "label": "Coherent input",
                    "headline": "Start with a stable input reference",
                    "explanation": "Every component begins in step so that any later difference comes purely from the physical geometry.",
                    "narration": format!("Welcome to {focus_topic}. Before jumping into equations, notice how the system starts with a coherent input that establishes a fixed reference."),
                    "highlightIds": ["n-source", "e1"],
                    "callout": "Fixed initial phase"
                },
                {
                    "id": "b2",
                    "label": "Geometric path shift",
                    "headline": "Geometry introduces a controlled path difference",
                    "explanation": "As contributions leave neighbouring elements at an angle, one must travel farther than the next.",
                    "narration": "Next, the physical geometry forces neighbouring paths to differ in length by a predictable amount depending on angle.",
                    "highlightIds": ["n-split", "e2"],
                    "callout": "Path difference Δx"
                },
                {
                    "id": "b3",
                    "label": "Phase condition",
                    "headline": "Whole-cycle alignment drives reinforcement",
                    "explanation": "When the path difference matches an integer number of cycles, contributions arrive in phase and reinforce strongly.",
                    "narration": "That path difference translates directly into phase alignment. Whole-cycle shifts reinforce, while half-cycle shifts cancel.",
                    "highlightIds": ["n-phase", "e3"],
                    "callout": "In phase → Reinforce"
                },
                {
                    "id": "b4",
                    "label": "Observable pattern",
                    "headline": "Sharp maxima emerge at the detector",
                    "explanation": "Across many elements, even a tiny deviation from exact alignment causes rapid cancellation, sharpening every peak.",
                    "narration": "Finally, superposition across the whole system creates distinct, razor-sharp maxima separated by dark regions.",
                    "highlightIds": ["n-pattern"],
                    "callout": "Sharp measurable peaks"
                }
            ],
            "checkpoint": {
                "prompt": "What happens to the observed output if neighbouring contributions arrive half a cycle out of phase?",
                "options": [
                    "They reinforce into a doubly tall maximum",
                    "They cancel destructively, creating a minimum",
                    "Their wavelength doubles immediately",
                    "Nothing changes as long as intensity is high"
                ],
                "correctIndex": 1,
                "explanation": "A half-cycle phase shift aligns crests with troughs so their displacements sum to zero, producing destructive cancellation."
            },
            "deepDive": {
                "intuition": "Think of rows of people clapping in a stadium: when every row stays exactly on the beat, the sound booms sharply; slight desynchronization washes it out.",
                "pitfall": "Avoid saying 'things overlap and get brighter' without naming the exact phase or path-difference condition — exam mark schemes require the causal condition.",
                "workedExample": "If Δx = 1.0 λ → in phase (peak); if Δx = 0.5 λ → antiphase (cancellation)."
            },
            "steps": [
                "Start with a coherent input reference.",
                "Geometry introduces a controlled path difference between elements.",
                "Whole-cycle alignment produces constructive reinforcement.",
                "Many-element superposition sharpens the observable maxima."
            ],
            "diagramCaption": format!("Causal mechanism model — {focus_topic}"),
            "narrationScript": format!("Welcome to {focus_topic}. Let's trace how coherent input, geometric path difference, and phase alignment combine to produce sharp observable maxima."),
            "references": [build_ref(1)]
        });

        let concept_1_slide_2 = json!({
            "title": "Live Parameter Lab: Explore the Response Curve",
            "subtitle": "Drag the sliders to see how spacing and wavelength reshape peaks in real time.",
            "keyTakeaway": "Decreasing spacing d or increasing wavelength λ spreads the maxima farther apart; increasing the number of elements sharpens each peak.",
            "visual": {
                "kind": "interactive_graph",
                "caption": "Real-time intensity & fringe response lab",
                "xLabel": "Position / Angle Coordinate (x)",
                "yLabel": "Normalized Intensity",
                "xMin": -3.0,
                "xMax": 3.0,
                "yMin": 0.0,
                "yMax": 1.15,
                "showFringeStrip": true,
                "params": [
                    { "key": "d", "label": "Spacing", "symbol": "d", "unit": "μm", "min": 0.6, "max": 2.4, "step": 0.1, "defaultValue": 1.2 },
                    { "key": "lam", "label": "Wavelength", "symbol": "λ", "unit": "μm", "min": 0.4, "max": 1.4, "step": 0.05, "defaultValue": 0.65 },
                    { "key": "sharp", "label": "Sharpness", "symbol": "N", "unit": "", "min": 1, "max": 5, "step": 1, "defaultValue": 2 }
                ],
                "curves": [
                    {
                        "id": "c-intensity",
                        "label": "Superposed Intensity",
                        "expression": "pow(cos(pi * d * x / lam), 2 * sharp) * exp(-0.14 * x * x)",
                        "tone": "primary"
                    },
                    {
                        "id": "c-envelope",
                        "label": "Envelope Bound",
                        "expression": "exp(-0.14 * x * x)",
                        "tone": "accent",
                        "dashed": true
                    }
                ],
                "markers": [
                    { "id": "m-zero", "xExpr": "0", "label": "n = 0 Central" },
                    { "id": "m-first", "xExpr": "lam / d", "label": "n = 1 Peak" },
                    { "id": "m-second", "xExpr": "2 * lam / d", "label": "n = 2 Peak" }
                ],
                "readoutLabel": "1st Peak Position (λ/d)",
                "readoutFormula": "lam / d",
                "readoutUnit": "rad"
            },
            "beats": [
                {
                    "id": "lab-1",
                    "label": "Baseline pattern",
                    "headline": "Observe the central and first-order peaks",
                    "explanation": "At x = 0 all paths are equal, so the central peak stays fixed regardless of parameter changes.",
                    "narration": "Here is the live response lab. Notice the bright central maximum at zero, flanked symmetrically by the first and second order peaks.",
                    "highlightIds": ["m-zero", "c-intensity"],
                    "paramPreset": { "d": 1.2, "lam": 0.65, "sharp": 2 },
                    "callout": "Central peak stays locked at x = 0"
                },
                {
                    "id": "lab-2",
                    "label": "Narrower spacing",
                    "headline": "Shrink spacing d → peaks spread wider",
                    "explanation": "Watch the n = 1 and n = 2 markers slide outward as d decreases: a steeper angle is needed to reach a full wavelength path difference.",
                    "narration": "Watch what happens when we reduce spacing d. The peaks spread much farther apart because a larger angle is required to accumulate one full cycle.",
                    "highlightIds": ["m-first", "m-second"],
                    "paramPreset": { "d": 0.8, "lam": 0.65, "sharp": 2 },
                    "callout": "Smaller d → wider angular spread"
                },
                {
                    "id": "lab-3",
                    "label": "Higher sharpness",
                    "headline": "More contributing elements narrow each peak",
                    "explanation": "Increasing N leaves peak positions untouched while crushing intensity everywhere between exact maxima.",
                    "narration": "Now watch sharpness N climb. Peak positions do not move, yet each bright band becomes dramatically narrower and easier to measure.",
                    "highlightIds": ["c-intensity", "c-envelope"],
                    "paramPreset": { "d": 1.2, "lam": 0.9, "sharp": 4 },
                    "callout": "Higher N → sharper peaks, same spacing"
                }
            ],
            "checkpoint": {
                "prompt": "If you switch to a longer wavelength (larger λ) while keeping spacing d constant, how do the non-zero peaks move?",
                "options": [
                    "They move closer to the central peak",
                    "They spread farther away from the central peak",
                    "Only the central peak shifts sideways",
                    "They disappear completely"
                ],
                "correctIndex": 1,
                "explanation": "Peak position scales proportionally with λ / d, so increasing λ pushes every non-zero order outward while n = 0 stays centered."
            },
            "deepDive": {
                "intuition": "Try dragging the Wavelength and Spacing sliders yourself right now — notice that λ and d pull the fringe spacing in opposite directions.",
                "pitfall": "Students often forget that the n = 0 central peak does NOT shift when λ or d changes because path difference is zero at the centre.",
                "workedExample": "At d = 1.2 μm and λ = 0.60 μm, first-order ratio λ/d = 0.50; doubling λ doubles the ratio to 1.00."
            },
            "steps": [
                "Observe the central peak locked at x = 0.",
                "Shrinking spacing d spreads higher-order peaks outward.",
                "Increasing N sharpens peaks without changing their positions."
            ],
            "diagramCaption": "Real-time intensity & fringe response lab",
            "narrationScript": "Explore how spacing, wavelength, and sharpness reshape the observed pattern in real time.",
            "references": [build_ref(2)]
        });

        let concept_2_slide_1 = json!({
            "title": "Formula Anatomy: Every Symbol Has a Physical Meaning",
            "subtitle": "Click any symbol to inspect its unit, physical meaning, and scaling behaviour.",
            "keyTakeaway": "Each variable in the governing relation encodes a concrete physical constraint — knowing how scaling each term shifts the balance eliminates rote memorization.",
            "visual": {
                "kind": "equation_walkthrough",
                "caption": "Interactive term-by-term formula breakdown",
                "formulaDisplay": "d · sin(θ) = n · λ",
                "terms": [
                    {
                        "id": "t-d",
                        "symbol": "d",
                        "name": "Element Spacing",
                        "unit": "m",
                        "role": "Centre-to-centre distance between adjacent slits or repeating units in the apparatus.",
                        "increaseEffect": "Increasing d reduces the angle θ needed for each order, packing maxima closer together.",
                        "tone": "primary"
                    },
                    {
                        "id": "t-theta",
                        "symbol": "sin(θ)",
                        "name": "Angular Factor",
                        "unit": "dimensionless",
                        "role": "Projects the spacing d along the outgoing ray direction to give the exact path difference Δx = d sin(θ).",
                        "increaseEffect": "Bounded strictly by sin(θ) ≤ 1, which sets a hard ceiling on the maximum observable order n_max.",
                        "tone": "accent"
                    },
                    {
                        "id": "t-n",
                        "symbol": "n",
                        "name": "Order Integer",
                        "unit": "0, 1, 2…",
                        "role": "Counts how many whole wavelengths of path difference separate adjacent rays at a constructive peak.",
                        "increaseEffect": "Higher orders appear at wider angles until n · λ exceeds d, after which no further orders exist.",
                        "tone": "positive"
                    },
                    {
                        "id": "t-lam",
                        "symbol": "λ",
                        "name": "Wavelength",
                        "unit": "m",
                        "role": "Spatial length of one complete wave cycle in the propagation medium.",
                        "increaseEffect": "Longer wavelengths demand a larger path difference per order, pushing maxima to wider angles.",
                        "tone": "caution"
                    }
                ],
                "workedSubstitution": "d = 2.0×10⁻⁶ m, λ = 5.0×10⁻⁷ m → n_max = floor(d / λ) = floor(4.0) = 4 orders"
            },
            "beats": [
                {
                    "id": "eq-1",
                    "label": "Left side: path geometry",
                    "headline": "d · sin(θ) is the geometric path difference",
                    "explanation": "Treat the left-hand side as a single geometric quantity: how much farther one ray travels than its neighbour.",
                    "narration": "Look at the left-hand side first. Rather than memorizing letters, read d times sine theta directly as the physical path difference between adjacent rays.",
                    "highlightIds": ["t-d", "t-theta"],
                    "callout": "LHS = physical path difference Δx"
                },
                {
                    "id": "eq-2",
                    "label": "Right side: whole cycles",
                    "headline": "n · λ enforces in-phase reinforcement",
                    "explanation": "Because n must be a whole integer, maxima occur ONLY when the path difference equals an exact integer multiple of wavelength.",
                    "narration": "The right-hand side enforces the constructive condition: path difference must equal an exact whole number n of wavelengths.",
                    "highlightIds": ["t-n", "t-lam"],
                    "callout": "RHS = integer wave cycles"
                },
                {
                    "id": "eq-3",
                    "label": "Physical ceiling",
                    "headline": "sin(θ) ≤ 1 caps the highest possible order",
                    "explanation": "Since sine of any angle cannot exceed 1, dividing d by λ and rounding down gives the exact maximum order visible on either side.",
                    "narration": "Finally, remember the geometric ceiling: sine theta can never exceed one, so rounding down d divided by lambda immediately tells you the highest order possible.",
                    "highlightIds": ["t-theta", "t-n"],
                    "callout": "n_max = floor(d / λ)"
                }
            ],
            "checkpoint": {
                "prompt": "If d / λ evaluates to 3.85, what is the highest observable integer order n on one side of the centre?",
                "options": [
                    "n = 4 (round to nearest integer)",
                    "n = 3 (always round down since sin θ ≤ 1)",
                    "n = 3.85 (non-integer orders are fainter)",
                    "n = 7 (sum both sides)"
                ],
                "correctIndex": 1,
                "explanation": "At n = 4 we would need sin(θ) = 4 / 3.85 > 1, which is geometrically impossible. Always round down to n_max = 3."
            },
            "deepDive": {
                "intuition": "Every equation in physics is a balanced sentence: 'The extra distance geometry creates (d sin θ) equals the exact whole cycles needed for alignment (n λ).'",
                "pitfall": "Never round UP when calculating n_max! Also convert lines-per-millimetre (N) using d = 1 / N in metres before substituting.",
                "workedExample": "300 lines/mm → d = 1 / (300×10³) = 3.33×10⁻⁶ m."
            },
            "steps": [
                "Read d·sin(θ) as the exact geometric path difference between adjacent rays.",
                "Read n·λ as the integer-cycle requirement for constructive reinforcement.",
                "Apply sin(θ) ≤ 1 and round down to find the maximum observable order."
            ],
            "diagramCaption": "Interactive term-by-term formula breakdown",
            "narrationScript": "Now let's connect the visual picture directly to the exact quantitative condition that examiners look for.",
            "references": [build_ref(2)]
        });

        let concept_2_slide_2 = json!({
            "title": "Boundary Cases: Standard Setup vs Limiting Regime",
            "subtitle": "Compare how the system behaves under contrasting physical regimes.",
            "keyTakeaway": "Comparing opposing regimes sharpens intuition and prevents vague answers during timed exam questions.",
            "visual": {
                "kind": "compare_matrix",
                "caption": "Regime contrast & quantitative indicators",
                "columns": [
                    {
                        "id": "col-constructive",
                        "title": "Constructive Peak Regime",
                        "tag": "Δx = nλ",
                        "summary": "Adjacent contributions arrive strictly in phase, amplifying net amplitude and energy density.",
                        "metrics": [
                            { "label": "Phase Coherence", "value": 98, "display": "0° / 360°" },
                            { "label": "Peak Intensity", "value": 95, "display": "Maximum" }
                        ],
                        "bullets": [
                            "Path difference equals an integer multiple of λ",
                            "Amplitudes add directly before squaring for intensity",
                            "Angular position increases with λ and decreases with d"
                        ],
                        "tone": "positive"
                    },
                    {
                        "id": "col-destructive",
                        "title": "Destructive Cancellation",
                        "tag": "Δx = (n + ½)λ",
                        "summary": "Opposing displacements cancel each other cleanly, routing energy away from this angle into the bright maxima.",
                        "metrics": [
                            { "label": "Phase Coherence", "value": 50, "display": "180° (π rad)" },
                            { "label": "Peak Intensity", "value": 6, "display": "Zero" }
                        ],
                        "bullets": [
                            "Path difference equals an odd half-wavelength",
                            "Total energy is conserved — redistributed to bright peaks",
                            "Many slits widen dark zones between narrow peaks"
                        ],
                        "tone": "caution"
                    }
                ]
            },
            "beats": [
                {
                    "id": "cmp-1",
                    "label": "Constructive regime",
                    "headline": "In-phase alignment concentrates energy into peaks",
                    "explanation": "When path difference hits an integer multiple of wavelength, amplitudes reinforce coherently.",
                    "narration": "Compare the two boundary regimes side by side. On the left, exact integer-wavelength path differences concentrate energy into bright maxima.",
                    "highlightIds": ["col-constructive"],
                    "callout": "0° phase → Maximum"
                },
                {
                    "id": "cmp-2",
                    "label": "Destructive regime",
                    "headline": "Antiphase cancellation redistributes energy",
                    "explanation": "Energy is never destroyed at a dark minimum — destructive interference simply prevents energy arriving at that angle.",
                    "narration": "On the right, half-wavelength shifts cancel displacement to zero. Crucially, energy is conserved — it is redistributed into the bright peaks.",
                    "highlightIds": ["col-destructive"],
                    "callout": "180° phase → Energy redistributed"
                }
            ],
            "deepDive": {
                "intuition": "Interference never creates or destroys total energy; it acts like a traffic director routing wave energy into selected directions.",
                "pitfall": "Never write 'energy is lost at dark fringes' — state explicitly that energy is conserved and redistributed to the maxima."
            },
            "steps": [
                "Constructive peaks require integer-wavelength path differences (0° phase).",
                "Destructive cancellation occurs at odd half-wavelengths while conserving total energy."
            ],
            "diagramCaption": "Regime contrast & quantitative indicators",
            "narrationScript": "Always test an explanation across both extremes: exact reinforcement versus complete cancellation.",
            "references": [build_ref(2)]
        });

        let concept_3_slide_1 = json!({
            "title": "Diagnostic Protocol: Solving Unfamiliar Exam Twists",
            "subtitle": "Follow this 4-stage reasoning sequence to earn full marks concisely.",
            "keyTakeaway": "Lock down what stays conserved first, then trace the exact directional change before writing a single equation.",
            "visual": {
                "kind": "timeline_sequence",
                "caption": "4-stage exam reasoning sequence",
                "stages": [
                    {
                        "id": "st-1",
                        "stepLabel": "STEP 01",
                        "title": "Pin the Invariant",
                        "summary": "Identify which physical quantity does NOT change when the apparatus or medium is modified.",
                        "stateBadge": "Conserved",
                        "tone": "primary"
                    },
                    {
                        "id": "st-2",
                        "stepLabel": "STEP 02",
                        "title": "Track the Perturbation",
                        "summary": "Note the exact parameter that changed (e.g. finer grating, medium index, or wavelength).",
                        "stateBadge": "Variable",
                        "tone": "accent"
                    },
                    {
                        "id": "st-3",
                        "stepLabel": "STEP 03",
                        "title": "Apply Governing Link",
                        "summary": "Connect the perturbation directly to the observable outcome using proportionality or phase logic.",
                        "stateBadge": "Mechanism",
                        "tone": "caution"
                    },
                    {
                        "id": "st-4",
                        "stepLabel": "STEP 04",
                        "title": "Check Boundary Limit",
                        "summary": "Verify extreme cases (central order unchanged, integer truncation, physical bounds).",
                        "stateBadge": "Verify",
                        "tone": "positive"
                    }
                ],
                "conservedNote": "Frequency f stays constant across media; central n = 0 position stays fixed; total wave energy is conserved."
            },
            "beats": [
                {
                    "id": "ex-1",
                    "label": "Pin invariants",
                    "headline": "Always state what remains constant first",
                    "explanation": "Examiners love scenarios where one variable secretly stays constant while another shifts.",
                    "narration": "When facing an unfamiliar exam twist, resist grabbing a calculator immediately. First, pin down which physical quantity remains strictly conserved.",
                    "highlightIds": ["st-1"],
                    "callout": "Lock the invariant first"
                },
                {
                    "id": "ex-2",
                    "label": "Trace perturbation",
                    "headline": "Isolate the exact parameter change",
                    "explanation": "Convert textual descriptions like 'more lines per millimetre' into the precise directional change in d.",
                    "narration": "Second, translate the wording carefully — for example, more lines per millimetre means a smaller spacing d, not a larger one.",
                    "highlightIds": ["st-2"],
                    "callout": "More lines/mm → smaller d"
                },
                {
                    "id": "ex-3",
                    "label": "Proportional link",
                    "headline": "State the causal direction unambiguously",
                    "explanation": "Link the changed parameter directly through the governing condition to predict how spacing, angle, or sharpness responds.",
                    "narration": "Third, trace that parameter straight through the governing principle to predict the exact directional shift in the pattern.",
                    "highlightIds": ["st-3", "st-4"],
                    "callout": "Concise, zero-filler marks"
                }
            ],
            "checkpoint": {
                "prompt": "A student replaces a grating with one having TWICE as many lines per millimetre. What happens to spacing d and the angular spread of peaks?",
                "options": [
                    "d doubles, so peaks move closer together",
                    "d halves, so peaks spread farther apart",
                    "d halves, and peaks move closer together",
                    "d stays the same, only brightness changes"
                ],
                "correctIndex": 1,
                "explanation": "Because d = 1 / N, doubling lines per millimetre halves d, which doubles sin(θ) for each order and spreads the peaks wider."
            },
            "deepDive": {
                "intuition": "The highest-scoring exam answers read like clean engineering diagnostics: Constant -> Changed -> Consequence.",
                "pitfall": "Confusing 'lines per mm' (N) with 'slit separation' (d) is the #1 calculation error in diffraction papers."
            },
            "steps": [
                "Identify which physical quantity remains constant.",
                "Translate wording accurately into the changed parameter.",
                "Predict the directional shift and check physical boundary limits."
            ],
            "diagramCaption": "4-stage exam reasoning sequence",
            "narrationScript": "Finally, let's stress-test your understanding against classic exam traps so you can explain the concept concisely under timed conditions.",
            "references": [build_ref(3)]
        });

        let concept_3_slide_2 = json!({
            "title": "Anatomy of a Full-Mark Feynman Explanation",
            "subtitle": "Inspect the 3 layers that turn a vague answer into a Brilliant (!!) explanation.",
            "keyTakeaway": "Combining plain-language intuition, exact causal conditions, and boundary awareness wins full marks without waffle.",
            "visual": {
                "kind": "layered_anatomy",
                "caption": "Three precision layers of an exam-ready explanation",
                "layerStyle": "stacked",
                "layers": [
                    {
                        "id": "l-mech",
                        "label": "Layer 1 · Physical Mechanism",
                        "summary": "Name the interacting quantities and how they physically combine.",
                        "detail": "State clearly what interacts (e.g. coherent waves from adjacent slits) and why a path difference arises before citing any formula.",
                        "metric": "Mark 1",
                        "tone": "primary"
                    },
                    {
                        "id": "l-cond",
                        "label": "Layer 2 · Exact Quantitative Condition",
                        "summary": "Give the unambiguous condition separating maxima from minima.",
                        "detail": "Replace vague words like 'lined up' with precise phase or integer-wavelength conditions and define every symbol used.",
                        "metric": "Mark 2",
                        "tone": "accent"
                    },
                    {
                        "id": "l-pred",
                        "label": "Layer 3 · Concrete Prediction & Invariant",
                        "summary": "State what changes, what stays constant, and why.",
                        "detail": "Close by tying the condition directly back to the scenario asked — proving genuine understanding rather than memorized text.",
                        "metric": "Mark 3",
                        "tone": "positive"
                    }
                ]
            },
            "beats": [
                {
                    "id": "lay-1",
                    "label": "Mechanism layer",
                    "headline": "Open with the physical mechanism",
                    "explanation": "Anchor your listener in what is physically happening before introducing symbols.",
                    "narration": "As you prepare to teach this concept back, stack your explanation in three crisp layers. Start with the physical mechanism.",
                    "highlightIds": ["l-mech"],
                    "callout": "Layer 1: Mechanism"
                },
                {
                    "id": "lay-2",
                    "label": "Condition layer",
                    "headline": "Follow with the exact governing condition",
                    "explanation": "Eliminate ambiguity by stating the quantitative condition cleanly.",
                    "narration": "Next, lock in the exact quantitative condition with zero hand-waving.",
                    "highlightIds": ["l-cond"],
                    "callout": "Layer 2: Condition"
                },
                {
                    "id": "lay-3",
                    "label": "Prediction layer",
                    "headline": "Finish with the scenario prediction",
                    "explanation": "Tie everything back to what shifts and what remains conserved in the question.",
                    "narration": "Finally, deliver a crisp prediction naming both what shifts and what stays constant. You are ready to teach!",
                    "highlightIds": ["l-pred"],
                    "callout": "Ready for Teach Turn"
                }
            ],
            "steps": [
                "Open with the underlying physical mechanism.",
                "State the exact quantitative condition unambiguously.",
                "Conclude with a concrete prediction naming invariants and changes."
            ],
            "diagramCaption": "Three precision layers of an exam-ready explanation",
            "narrationScript": "Stack your explanation in three layers: mechanism, exact condition, and concrete prediction.",
            "references": [build_ref(3)]
        });

        let structured = json!({
            "lessonSummary": format!("Interactive visual Feynman lesson on {focus_topic} calibrated for strict mark-scheme clarity."),
            "concepts": [
                {
                    "title": format!("Foundations of {focus_topic}"),
                    "teachingGoal": "Explain the underlying physical mechanism in plain language and state the core relationship accurately.",
                    "slides": [concept_1_slide_1, concept_1_slide_2],
                    "studentPromptContext": format!("Act as a curious student learning {focus_topic}. Challenge vague wording and ask 'why' when steps are skipped."),
                    "mentorPromptContext": "Provide Socratic guidance without ever revealing mark-scheme formulas or exact missing marking criteria.",
                    "questionBank": [
                        {
                            "prompt": format!("Hey, I was sketching out {focus_topic} and realized I can name the final pattern, but I can't actually explain *why* it happens or what condition has to hold for it to appear. Could you walk me through the core principle?"),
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
                    "slides": [concept_2_slide_1, concept_2_slide_2],
                    "studentPromptContext": format!("Ask how the measurable outcome in {focus_topic} changes when key parameters are adjusted, and probe any skipped algebraic reasoning."),
                    "mentorPromptContext": "Prompt the learner to sketch the relationship on the whiteboard first. Keep all unexplained marking criteria strictly hidden.",
                    "questionBank": [
                        {
                            "prompt": format!("Wait — my friend just told me that {focus_topic} 'basically happens whenever two waves overlap slightly.' That sounds way too vague for full marks. What exact quantitative condition actually has to be met, and why does changing a parameter shift the result?"),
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
                    "slides": [concept_3_slide_1, concept_3_slide_2],
                    "studentPromptContext": format!("Present a slightly twisted exam scenario on {focus_topic} and test whether the learner can explain it clearly without jargon."),
                    "mentorPromptContext": "Reward concise full-mark answers with Brilliant (!!); guide incomplete answers back to first principles without spoiling missed criteria.",
                    "questionBank": [
                        {
                            "prompt": format!("I was trying a past-paper twist on {focus_topic} where they tweak the experimental setup halfway through, and I got completely tangled on what actually changes versus what stays fixed. How should I reason through it?"),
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
            model: Some("explainee-offline-demo-v2".into()),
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
