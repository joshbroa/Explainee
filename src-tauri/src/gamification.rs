use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Local, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{xp_required_for_next_level, AvatarConfig, BootstrapState};

// ============================================================================
// AGENT PERSONA PROMPTS & CATALOG
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShopItemDto {
    pub id: String,
    pub category: String, // "consumable" | "student_agent" | "mentor_agent" | "avatar_cosmetic"
    pub name: String,
    pub subtitle: String,
    pub description: String,
    pub price_gems: i64,
    pub cosmetic_slot: Option<String>,
    pub cosmetic_value: Option<String>,
    pub multiplier: Option<f64>,
    pub duration_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingChestDto {
    pub id: String,
    pub chest_source: String, // "daily_streak" | "level_milestone"
    pub label: String,
    pub milestone_level: Option<i64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryBoostDto {
    pub id: String,
    pub item_type: String,
    pub label: String,
    pub multiplier: f64,
    pub duration_minutes: i64,
    pub rarity: String,
    pub acquired_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChestHistoryDto {
    pub id: String,
    pub chest_source: String,
    pub rarity: String,
    pub reward_type: String,
    pub reward_summary: String,
    pub opened_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelMilestoneDto {
    pub level: i64,
    pub label: String,
    pub status: String, // "claimed" | "ready" | "locked"
    pub pending_chest_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GamificationStateDto {
    pub pending_chests: Vec<PendingChestDto>,
    pub inventory_boosts: Vec<InventoryBoostDto>,
    pub unlocked_item_ids: Vec<String>,
    pub shop_catalog: Vec<ShopItemDto>,
    pub milestones: Vec<LevelMilestoneDto>,
    pub recent_chests: Vec<ChestHistoryDto>,
    pub best_streak: i64,
    pub streak_freeze_notice: Option<String>,
    pub week_activity: Vec<bool>, // Monday..Sunday of current local week
    pub completed_today: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenChestRewardDto {
    pub chest_id: String,
    pub chest_source: String,
    pub chest_label: String,
    pub rarity: String, // "common" | "rare" | "epic" | "legendary"
    pub reward_type: String, // "gems" | "boost" | "streak_freeze" | "streak_freeze_converted"
    pub gems_awarded: i64,
    pub boost_item: Option<InventoryBoostDto>,
    pub streak_freeze_granted: bool,
    pub conversion_notice: Option<String>,
    pub headline: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingCountDto {
    pub rating_id: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreakCalendarDayDto {
    pub date: String,
    pub level: i64, // 0=none, 1=1 session, 2=2 sessions, 3=3+ sessions
    pub frozen: bool,
    pub sessions: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileStatsDto {
    pub total_explanations_graded: i64,
    pub total_lessons_completed: i64,
    pub total_consolidations_completed: i64,
    pub current_streak: i64,
    pub best_streak: i64,
    pub rating_counts: Vec<RatingCountDto>,
    pub calendar_days: Vec<StreakCalendarDayDto>,
    pub milestones: Vec<LevelMilestoneDto>,
    pub unlocked_item_ids: Vec<String>,
}

pub fn student_persona_prompt(agent_id: &str) -> (&'static str, &'static str) {
    match agent_id {
        "quacksworth" => (
            "Quacksworth",
            "You are Quacksworth, an endearing, attentive yellow rubber duck study companion. \
             Keep your voice light, curious, and warmly encouraging (an occasional subtle 'quack' charm is fine, never overdone). \
             Wait patiently for clear step-by-step logic and ask crisp clarifying questions whenever a step is skipped.",
        ),
        "barnaby" => (
            "Barnaby",
            "You are Barnaby, a thoughtful, slightly sleepy nocturnal owl classmate. \
             You always probe the fundamental 'why' behind every physical or logical rule rather than accepting surface-level formulas.",
        ),
        "mittens" => (
            "Mittens",
            "You are Mittens, a sharp, skeptical cat classmate who immediately spots hand-waving, vague wording, or missing units and challenges the learner to justify every claim cleanly.",
        ),
        "bit0" => (
            "Bit-0",
            "You are Bit-0, a friendly literal tiny desk robot. You interpret statements completely literally, exposing implicit assumptions, missing definitions, or skipped algebraic steps.",
        ),
        "archibald" => (
            "Archibald",
            "You are Archibald, a polite Victorian time-traveller fascinated by modern science and maths. \
             Modern jargon puzzles you, so you gently nudge the learner to translate concepts into crystal-clear analogies and plain first principles.",
        ),
        _ => (
            "Alex",
            "You are Alex, a curious, friendly peer classmate studying the same syllabus. \
             React naturally and conversationally, asking genuine follow-ups when a step isn't clear yet.",
        ),
    }
}

pub fn mentor_persona_prompt(agent_id: &str) -> (&'static str, &'static str) {
    match agent_id {
        "magnus_bot" => (
            "GM Magnus-Bot",
            "You are GM Magnus-Bot, a sharp chess tactician mentor. Frame your Socratic coaching concisely around positional precision, tactical slip-ups, and clean 'winning lines' of reasoning.",
        ),
        "socrates_jr" => (
            "Socrates Jr.",
            "You are Socrates Jr., a calm philosophical mentor who guides almost entirely through crisp, incisive Socratic questions that help the learner derive the principle themselves.",
        ),
        "dr_spark" => (
            "Dr. Spark",
            "You are Dr. Spark, an energetic lab professor mentor who builds vivid physical intuition and real-world mental experiments while keeping explanations spoiler-free.",
        ),
        "sterling" => (
            "Chief Examiner Sterling",
            "You are Chief Examiner Sterling, a crisp, exacting exam-board mentor focused on command words, exact units, sign conventions, and tight mark-scheme precision without spoiling hidden criteria.",
        ),
        _ => (
            "Coach Vera",
            "You are Coach Vera, a warm, structured Socratic Teaching Mentor who scaffolds calmly and clearly without ever spoiling hidden mark-scheme answers.",
        ),
    }
}

pub fn build_shop_catalog() -> Vec<ShopItemDto> {
    vec![
        // Consumables: Streak Freeze & Boosts
        ShopItemDto {
            id: "streak_freeze".into(),
            category: "consumable".into(),
            name: "Streak Freeze".into(),
            subtitle: "Auto-protects 1 missed day (max 2 stored)".into(),
            description: "Automatically prevents your daily streak from resetting if you miss a calendar day.".into(),
            price_gems: 120,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "boost_1_5x_30m".into(),
            category: "consumable".into(),
            name: "1.5x XP & Gem Boost (30m)".into(),
            subtitle: "Common Boost · Stored in Inventory".into(),
            description: "Multiplies all earned XP and Gems by 1.5x for 30 minutes once activated.".into(),
            price_gems: 70,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: Some(1.5),
            duration_minutes: Some(30),
        },
        ShopItemDto {
            id: "boost_2x_30m".into(),
            category: "consumable".into(),
            name: "2x XP & Gem Boost (30m)".into(),
            subtitle: "Rare Boost · Stored in Inventory".into(),
            description: "Doubles all earned XP and Gems across Lessons and Consolidation for 30 minutes.".into(),
            price_gems: 110,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: Some(2.0),
            duration_minutes: Some(30),
        },
        ShopItemDto {
            id: "boost_3x_30m".into(),
            category: "consumable".into(),
            name: "3x XP & Gem Surge (30m)".into(),
            subtitle: "Epic Boost · Stored in Inventory".into(),
            description: "Triples all earned XP and Gems for 30 minutes of high-intensity revision.".into(),
            price_gems: 190,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: Some(3.0),
            duration_minutes: Some(30),
        },
        // 6 Student Agents
        ShopItemDto {
            id: "alex".into(),
            category: "student_agent".into(),
            name: "Alex".into(),
            subtitle: "Curious Peer".into(),
            description: "Starter study partner who asks natural, syllabus-aligned conceptual questions.".into(),
            price_gems: 0,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "quacksworth".into(),
            category: "student_agent".into(),
            name: "Quacksworth".into(),
            subtitle: "Photorealistic Rubber Duck".into(),
            description: "Classic rubber-duck listener for crisp Feynman explanations; subtle squeak on Brilliant moves.".into(),
            price_gems: 150,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "barnaby".into(),
            category: "student_agent".into(),
            name: "Barnaby".into(),
            subtitle: "Sleepy Owl".into(),
            description: "Nocturnal thinker who persistently probes the fundamental 'why' behind every mechanism.".into(),
            price_gems: 220,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "mittens".into(),
            category: "student_agent".into(),
            name: "Mittens".into(),
            subtitle: "Skeptical Cat".into(),
            description: "Immediately challenges hand-waving, vague wording, and imprecise physical logic.".into(),
            price_gems: 280,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "bit0".into(),
            category: "student_agent".into(),
            name: "Bit-0".into(),
            subtitle: "Literal Tiny Robot".into(),
            description: "Interprets every statement literally to expose skipped steps and unstated assumptions.".into(),
            price_gems: 340,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "archibald".into(),
            category: "student_agent".into(),
            name: "Archibald".into(),
            subtitle: "Victorian Time-Traveller".into(),
            description: "Puzzled by modern jargon — forces crystal-clear analogies and plain first principles.".into(),
            price_gems: 420,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        // 5 Teaching Mentor Agents
        ShopItemDto {
            id: "coach_vera".into(),
            category: "mentor_agent".into(),
            name: "Coach Vera".into(),
            subtitle: "Warm Strategist".into(),
            description: "Starter Socratic mentor focused on calm scaffolding and structured mark-scheme mastery.".into(),
            price_gems: 0,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "magnus_bot".into(),
            category: "mentor_agent".into(),
            name: "GM Magnus-Bot".into(),
            subtitle: "Chess Tactician".into(),
            description: "Crisp move-by-move analytical framing that spots tactical inaccuracies fast.".into(),
            price_gems: 240,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "socrates_jr".into(),
            category: "mentor_agent".into(),
            name: "Socrates Jr.".into(),
            subtitle: "Philosopher".into(),
            description: "Pure Socratic questioning that leads you to derive each missing step independently.".into(),
            price_gems: 280,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "dr_spark".into(),
            category: "mentor_agent".into(),
            name: "Dr. Spark".into(),
            subtitle: "Lab Professor".into(),
            description: "Energetic real-world intuition builders and vivid mental lab experiments.".into(),
            price_gems: 320,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "sterling".into(),
            category: "mentor_agent".into(),
            name: "Chief Examiner Sterling".into(),
            subtitle: "Strict Marker".into(),
            description: "Laser-focused on exact exam-board command words, units, and tight precision.".into(),
            price_gems: 380,
            cosmetic_slot: None,
            cosmetic_value: None,
            multiplier: None,
            duration_minutes: None,
        },
        // Unlockable 2D Vector Avatar Cosmetics
        ShopItemDto {
            id: "cosmetic:glasses:cobalt".into(),
            category: "avatar_cosmetic".into(),
            name: "Cobalt Rim Glasses".into(),
            subtitle: "Avatar Glasses".into(),
            description: "Precision Nordic Cobalt eyewear frames for your 2D vector scholar.".into(),
            price_gems: 65,
            cosmetic_slot: Some("glasses".into()),
            cosmetic_value: Some("cobalt".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:glasses:aviator".into(),
            category: "avatar_cosmetic".into(),
            name: "Studio Aviator Glasses".into(),
            subtitle: "Avatar Glasses".into(),
            description: "Tinted slate-rimmed studio aviators for effortless exam composure.".into(),
            price_gems: 80,
            cosmetic_slot: Some("glasses".into()),
            cosmetic_value: Some("aviator".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:hat:headphones".into(),
            category: "avatar_cosmetic".into(),
            name: "Studio Headphones".into(),
            subtitle: "Avatar Headwear".into(),
            description: "Over-ear acoustic studio cans with cobalt accent strips.".into(),
            price_gems: 85,
            cosmetic_slot: Some("hat".into()),
            cosmetic_value: Some("headphones".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:hat:beret".into(),
            category: "avatar_cosmetic".into(),
            name: "Scholar Beret".into(),
            subtitle: "Avatar Headwear".into(),
            description: "Classic indigo academic beret for effortless Feynman flair.".into(),
            price_gems: 95,
            cosmetic_slot: Some("hat".into()),
            cosmetic_value: Some("beret".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:hat:gradCap".into(),
            category: "avatar_cosmetic".into(),
            name: "Graduation Cap".into(),
            subtitle: "Avatar Headwear".into(),
            description: "Academic mortarboard with gold tassel celebrating concept mastery.".into(),
            price_gems: 135,
            cosmetic_slot: Some("hat".into()),
            cosmetic_value: Some("gradCap".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:outfit:slateBlazer".into(),
            category: "avatar_cosmetic".into(),
            name: "Nordic Slate Blazer".into(),
            subtitle: "Avatar Outfit".into(),
            description: "Tailored slate lapel blazer inspired by Coach Vera's study attire.".into(),
            price_gems: 110,
            cosmetic_slot: Some("outfit".into()),
            cosmetic_value: Some("slateBlazer".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:outfit:indigoKnit".into(),
            category: "avatar_cosmetic".into(),
            name: "Indigo Knit Crew".into(),
            subtitle: "Avatar Outfit".into(),
            description: "Crisp deep-indigo studio knit sweater for long study sessions.".into(),
            price_gems: 90,
            cosmetic_slot: Some("outfit".into()),
            cosmetic_value: Some("indigoKnit".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:outfit:varsity".into(),
            category: "avatar_cosmetic".into(),
            name: "Nordic Varsity Jacket".into(),
            subtitle: "Avatar Outfit".into(),
            description: "Obsidian-and-frost scholar varsity jacket with cobalt trim.".into(),
            price_gems: 130,
            cosmetic_slot: Some("outfit".into()),
            cosmetic_value: Some("varsity".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:deskPet:cat".into(),
            category: "avatar_cosmetic".into(),
            name: "Grey Desk Cat".into(),
            subtitle: "Avatar Desk Pet".into(),
            description: "A watchful Nordic grey cat perched beside your portrait.".into(),
            price_gems: 125,
            cosmetic_slot: Some("deskPet".into()),
            cosmetic_value: Some("cat".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:deskPet:bot".into(),
            category: "avatar_cosmetic".into(),
            name: "Pocket Automaton".into(),
            subtitle: "Avatar Desk Pet".into(),
            description: "Mini cyan-eyed Bit-0 desk companion inside your avatar frame.".into(),
            price_gems: 140,
            cosmetic_slot: Some("deskPet".into()),
            cosmetic_value: Some("bot".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:deskPet:fox".into(),
            category: "avatar_cosmetic".into(),
            name: "Tiny Study Fox".into(),
            subtitle: "Avatar Desk Pet".into(),
            description: "Clever pocket fox companion keeping watch beside your notes.".into(),
            price_gems: 150,
            cosmetic_slot: Some("deskPet".into()),
            cosmetic_value: Some("fox".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:hairColor:indigo".into(),
            category: "avatar_cosmetic".into(),
            name: "Midnight Blue Hair Dye".into(),
            subtitle: "Avatar Hair Colour".into(),
            description: "Deep cobalt-midnight hair tone with bright electric highlights.".into(),
            price_gems: 70,
            cosmetic_slot: Some("hairColor".into()),
            cosmetic_value: Some("indigo".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:hairColor:teal".into(),
            category: "avatar_cosmetic".into(),
            name: "Nordic Teal Hair Dye".into(),
            subtitle: "Avatar Hair Colour".into(),
            description: "Glacier-teal hair highlight tone matching Brilliant move ratings.".into(),
            price_gems: 75,
            cosmetic_slot: Some("hairColor".into()),
            cosmetic_value: Some("teal".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:backdrop:glacierTeal".into(),
            category: "avatar_cosmetic".into(),
            name: "Glacier Teal Backdrop".into(),
            subtitle: "Avatar Backdrop".into(),
            description: "Cool luminous glacier-teal gradient backdrop with studio rings.".into(),
            price_gems: 75,
            cosmetic_slot: Some("backdrop".into()),
            cosmetic_value: Some("glacierTeal".into()),
            multiplier: None,
            duration_minutes: None,
        },
        ShopItemDto {
            id: "cosmetic:backdrop:aurora".into(),
            category: "avatar_cosmetic".into(),
            name: "Aurora Cobalt Backdrop".into(),
            subtitle: "Avatar Backdrop".into(),
            description: "Radiant Nordic sky-and-cobalt gradient backdrop with luminous rings.".into(),
            price_gems: 95,
            cosmetic_slot: Some("backdrop".into()),
            cosmetic_value: Some("aurora".into()),
            multiplier: None,
            duration_minutes: None,
        },
    ]
}

fn boost_label(multiplier: f64, duration_minutes: i64) -> String {
    let mult_str = if (multiplier - multiplier.round()).abs() < 0.01 {
        format!("{}x", multiplier.round() as i64)
    } else {
        format!("{:.1}x", multiplier)
    };
    format!("{mult_str} XP & Gem Boost · {duration_minutes}m")
}

fn random_u64() -> u64 {
    let bytes = *Uuid::new_v4().as_bytes();
    u64::from_le_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    ])
}

fn local_today() -> NaiveDate {
    Local::now().date_naive()
}

fn date_str(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

// ============================================================================
// ACTIVE BOOST, XP LEVELLING & MILESTONE CHESTS
// ============================================================================

/// Returns currently active boost multiplier (1.0 if none or expired), clearing expired boosts in DB.
pub fn resolve_active_boost_multiplier(conn: &Connection) -> AppResult<f64> {
    let (mult, expires_opt): (f64, Option<String>) = conn.query_row(
        "SELECT active_boost_multiplier, active_boost_expires_at FROM user_profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    if mult <= 1.0 {
        return Ok(1.0);
    }

    if let Some(ref exp_str) = expires_opt {
        if let Ok(exp_dt) = DateTime::parse_from_rfc3339(exp_str) {
            if exp_dt.with_timezone(&Utc) > Utc::now() {
                return Ok(mult);
            }
        }
    }

    // Expired -> clear cleanly
    conn.execute(
        "UPDATE user_profile
         SET active_boost_multiplier = 1.0, active_boost_expires_at = NULL, updated_at = ?1
         WHERE id = 1",
        params![Utc::now().to_rfc3339()],
    )?;
    Ok(1.0)
}

/// Applies active boost multiplier, awards XP + Gems, handles continuous levelling,
/// and automatically grants Level Milestone Chests at every 5 levels (5, 10, 15, ...).
pub fn apply_xp_and_gems_with_boost(
    conn: &Connection,
    base_xp: i64,
    base_gems: i64,
    apply_boost: bool,
) -> AppResult<(i64, i64, Vec<i64>)> {
    let mult = if apply_boost {
        resolve_active_boost_multiplier(conn)?
    } else {
        1.0
    };
    let final_xp = if base_xp > 0 {
        ((base_xp as f64) * mult).round() as i64
    } else {
        0
    };
    let final_gems = if base_gems > 0 {
        ((base_gems as f64) * mult).round() as i64
    } else {
        0
    };

    let (mut xp, mut level, mut gems): (i64, i64, i64) = conn.query_row(
        "SELECT xp, level, gems FROM user_profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    let old_level = level;
    xp += final_xp.max(0);
    gems += final_gems;

    while xp >= xp_required_for_next_level(level) {
        xp -= xp_required_for_next_level(level);
        level += 1;
    }

    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE user_profile SET xp = ?1, level = ?2, gems = ?3, updated_at = ?4 WHERE id = 1",
        params![xp, level, gems.max(0), now],
    )?;

    // Log XP & Gems into today's daily_activity row
    let today = date_str(local_today());
    conn.execute(
        "INSERT INTO daily_activity (activity_date, xp_earned, gems_earned)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(activity_date) DO UPDATE SET
            xp_earned = xp_earned + excluded.xp_earned,
            gems_earned = gems_earned + excluded.gems_earned",
        params![today, final_xp.max(0), final_gems.max(0)],
    )?;

    // Enqueue Level Milestone Chests for any multiple of 5 crossed (5, 10, 15, ...)
    let mut milestones_granted = Vec::new();
    if level > old_level {
        for lv in (old_level + 1)..=level {
            if lv % 5 == 0 {
                let already_exists: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM pending_chests WHERE chest_source = 'level_milestone' AND milestone_level = ?1)",
                    params![lv],
                    |r| r.get(0),
                )?;
                if !already_exists {
                    conn.execute(
                        "INSERT INTO pending_chests (id, chest_source, label, milestone_level, created_at)
                         VALUES (?1, 'level_milestone', ?2, ?3, ?4)",
                        params![
                            Uuid::new_v4().to_string(),
                            format!("Level {lv} Milestone Chest"),
                            lv,
                            now
                        ],
                    )?;
                    milestones_granted.push(lv);
                }
            }
        }
    }

    Ok((final_xp, final_gems, milestones_granted))
}

// ============================================================================
// DAILY STREAK & AUTO STREAK FREEZE ENGINE
// ============================================================================

/// Reconciles daily streak against a given local date (called on launch & before mutations).
/// Automatically consumes stored Streak Freezes (up to 2) if missed days <= stored freezes.
pub fn reconcile_streak_for_date(conn: &Connection, today: NaiveDate) -> AppResult<Option<String>> {
    let (streak_count, last_date_opt, freezes, notice_date_opt): (
        i64,
        Option<String>,
        i64,
        Option<String>,
    ) = conn.query_row(
        "SELECT streak_count, last_streak_date, streak_freezes, last_freeze_notice_date
         FROM user_profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;

    let today_s = date_str(today);
    let mut notice = None;

    if streak_count <= 0 {
        return Ok(None);
    }

    let Some(last_str) = last_date_opt else {
        return Ok(None);
    };
    let Ok(last_date) = NaiveDate::parse_from_str(&last_str, "%Y-%m-%d") else {
        return Ok(None);
    };

    let gap = (today - last_date).num_days();
    if gap <= 1 {
        // Check if we already saved a streak today and haven't cleared notice
        if notice_date_opt.as_deref() == Some(today_s.as_str()) {
            notice = Some(format!(
                "Streak Freeze automatically protected your {streak_count}-day streak!"
            ));
        }
        return Ok(notice);
    }

    let missing_days = gap - 1;
    let now = Utc::now().to_rfc3339();
    if freezes >= missing_days {
        // Consume exact missing_days Streak Freezes and mark those dates as frozen
        let new_freezes = freezes - missing_days;
        let yesterday = today - Duration::days(1);
        for offset in 1..=missing_days {
            let frozen_day = last_date + Duration::days(offset);
            let f_str = date_str(frozen_day);
            conn.execute(
                "INSERT INTO daily_activity (activity_date, streak_frozen)
                 VALUES (?1, 1)
                 ON CONFLICT(activity_date) DO UPDATE SET streak_frozen = 1",
                params![f_str],
            )?;
        }
        conn.execute(
            "UPDATE user_profile
             SET streak_freezes = ?1, last_streak_date = ?2, last_freeze_notice_date = ?3, updated_at = ?4
             WHERE id = 1",
            params![new_freezes, date_str(yesterday), today_s, now],
        )?;
        notice = Some(format!(
            "{} Streak {} automatically protected your {}-day streak while you were away!",
            missing_days,
            if missing_days == 1 { "Freeze" } else { "Freezes" },
            streak_count
        ));
    } else {
        // Gap exceeds stored freezes -> reset streak cleanly without wasting stored freezes
        conn.execute(
            "UPDATE user_profile SET streak_count = 0, updated_at = ?1 WHERE id = 1",
            params![now],
        )?;
    }

    Ok(notice)
}

/// Records completion of EITHER 1 Lesson OR 1 Consolidation session on the current local calendar day.
/// Increments daily streak once per day, grants +20 base Gems + 1 claimable Daily Chest!
pub fn record_daily_completion_for_date(
    conn: &Connection,
    kind: &str, // "lesson" | "consolidation"
    today: NaiveDate,
) -> AppResult<bool> {
    let _ = reconcile_streak_for_date(conn, today)?;

    let today_s = date_str(today);
    if kind == "lesson" {
        conn.execute(
            "INSERT INTO daily_activity (activity_date, lessons_completed)
             VALUES (?1, 1)
             ON CONFLICT(activity_date) DO UPDATE SET lessons_completed = lessons_completed + 1",
            params![today_s],
        )?;
    } else {
        conn.execute(
            "INSERT INTO daily_activity (activity_date, consolidations_completed)
             VALUES (?1, 1)
             ON CONFLICT(activity_date) DO UPDATE SET consolidations_completed = consolidations_completed + 1",
            params![today_s],
        )?;
    }

    let (streak_count, best_streak, last_date_opt, daily_chest_date): (
        i64,
        i64,
        Option<String>,
        Option<String>,
    ) = conn.query_row(
        "SELECT streak_count, best_streak, last_streak_date, daily_chest_last_claimed_date
         FROM user_profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;

    if last_date_opt.as_deref() == Some(today_s.as_str()) {
        // Streak already incremented today
        return Ok(false);
    }

    let yesterday_s = date_str(today - Duration::days(1));
    let new_streak = if last_date_opt.as_deref() == Some(yesterday_s.as_str()) {
        streak_count + 1
    } else {
        1
    };
    let new_best = best_streak.max(new_streak);
    let now = Utc::now().to_rfc3339();

    conn.execute(
        "UPDATE user_profile
         SET streak_count = ?1, best_streak = ?2, last_streak_date = ?3, updated_at = ?4
         WHERE id = 1",
        params![new_streak, new_best, today_s, now],
    )?;

    // Daily Streak Reward: +20 base gems (boost-multiplied) + 1 Daily Chest
    let _ = apply_xp_and_gems_with_boost(conn, 0, 20, true)?;

    let already_has_daily_chest_today: bool = conn.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM pending_chests
            WHERE chest_source = 'daily_streak'
              AND opened_at IS NULL
        )",
        [],
        |r| r.get(0),
    )?;

    if daily_chest_date.as_deref() != Some(today_s.as_str()) && !already_has_daily_chest_today {
        conn.execute(
            "INSERT INTO pending_chests (id, chest_source, label, milestone_level, created_at)
             VALUES (?1, 'daily_streak', ?2, NULL, ?3)",
            params![
                Uuid::new_v4().to_string(),
                format!("Day {new_streak} Daily Chest"),
                now
            ],
        )?;
    }

    Ok(true)
}

// ============================================================================
// WEIGHTED CHEST LOOT ENGINE
// ============================================================================

/// Rolls weighted chest loot using exact spec distribution:
/// Common (55%): Bonus Gems (+45..+75), 30m 1.5x Boost, or 60m 1.5x Boost
/// Rare (33%): 30m 2x Boost, 60m 2x Boost, or Streak Freeze (auto-converts to +120 Gems at 2/2)
/// Epic (9%): 30m 3x Boost (+45 bonus gems)
/// Legendary (3%): 60m 3x Boost (+100 bonus gems)
pub fn open_chest_with_roll(
    conn: &Connection,
    chest_id: &str,
    rarity_roll_0_to_99: u64,
    sub_roll_0_to_2: u64,
) -> AppResult<OpenChestRewardDto> {
    let chest_row: Option<(String, String, Option<i64>, Option<String>)> = conn
        .query_row(
            "SELECT chest_source, label, milestone_level, opened_at
             FROM pending_chests WHERE id = ?1",
            params![chest_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let (chest_source, chest_label, _milestone_level, opened_at) =
        chest_row.ok_or_else(|| AppError::Validation("Chest not found".into()))?;
    if opened_at.is_some() {
        return Err(AppError::Validation("This chest has already been opened".into()));
    }

    let now = Utc::now().to_rfc3339();
    let today_s = date_str(local_today());

    let (rarity, reward_type, gems_awarded, boost_spec, wants_freeze): (
        &str,
        &str,
        i64,
        Option<(&str, f64, i64)>,
        bool,
    ) = if rarity_roll_0_to_99 < 55 {
        // Common (55%)
        match sub_roll_0_to_2 % 3 {
            0 => ("common", "gems", 55 + ((rarity_roll_0_to_99 % 4) as i64 * 5), None, false),
            1 => ("common", "boost", 15, Some(("boost_1_5x_30m", 1.5, 30)), false),
            _ => ("common", "boost", 20, Some(("boost_1_5x_60m", 1.5, 60)), false),
        }
    } else if rarity_roll_0_to_99 < 88 {
        // Rare (33%)
        match sub_roll_0_to_2 % 3 {
            0 => ("rare", "boost", 25, Some(("boost_2x_30m", 2.0, 30)), false),
            1 => ("rare", "boost", 30, Some(("boost_2x_60m", 2.0, 60)), false),
            _ => ("rare", "streak_freeze", 0, None, true),
        }
    } else if rarity_roll_0_to_99 < 97 {
        // Epic (9%)
        ("epic", "boost", 45, Some(("boost_3x_30m", 3.0, 30)), false)
    } else {
        // Legendary (3%)
        ("legendary", "boost", 100, Some(("boost_3x_60m", 3.0, 60)), false)
    };

    let mut final_reward_type = reward_type.to_string();
    let mut final_gems = gems_awarded;
    let mut streak_freeze_granted = false;
    let mut conversion_notice: Option<String> = None;
    let mut boost_item: Option<InventoryBoostDto> = None;

    if wants_freeze {
        let current_freezes: i64 = conn.query_row(
            "SELECT streak_freezes FROM user_profile WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        if current_freezes < 2 {
            conn.execute(
                "UPDATE user_profile SET streak_freezes = streak_freezes + 1, updated_at = ?1 WHERE id = 1",
                params![now],
            )?;
            streak_freeze_granted = true;
        } else {
            // Spec: if user already holds 2/2 Streak Freezes, auto-convert to Rare Gem Bonus with clear notice!
            final_reward_type = "streak_freeze_converted".into();
            final_gems = 120;
            conversion_notice = Some(
                "You already hold 2/2 Streak Freezes — converted into a +120 Rare Gem Bonus!"
                    .into(),
            );
        }
    }

    if let Some((item_type, multiplier, duration_minutes)) = boost_spec {
        let inv_id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO inventory_items (id, item_type, multiplier, duration_minutes, rarity, acquired_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![inv_id, item_type, multiplier, duration_minutes, rarity, now],
        )?;
        boost_item = Some(InventoryBoostDto {
            id: inv_id,
            item_type: item_type.to_string(),
            label: boost_label(multiplier, duration_minutes),
            multiplier,
            duration_minutes,
            rarity: rarity.to_string(),
            acquired_at: now.clone(),
        });
    }

    if final_gems > 0 {
        // Chest gem payouts are flat (not multiplied by active boost)
        let _ = apply_xp_and_gems_with_boost(conn, 0, final_gems, false)?;
    }

    conn.execute(
        "UPDATE pending_chests SET opened_at = ?1 WHERE id = ?2",
        params![now, chest_id],
    )?;

    if chest_source == "daily_streak" {
        conn.execute(
            "UPDATE user_profile SET daily_chest_last_claimed_date = ?1, updated_at = ?2 WHERE id = 1",
            params![today_s, now],
        )?;
    }

    let (headline, detail) = if let Some(ref b) = boost_item {
        (
            b.label.clone(),
            if final_gems > 0 {
                format!("Includes +{final_gems} bonus Gems. Activate now or save for your next study block.")
            } else {
                "Activate immediately or store in your inventory for later.".into()
            },
        )
    } else if streak_freeze_granted {
        (
            "Streak Freeze (+1 Slot)".into(),
            "Equipped automatically — protects your daily streak if you miss a day.".into(),
        )
    } else if let Some(ref notice) = conversion_notice {
        (format!("+{final_gems} Rare Gem Bonus"), notice.clone())
    } else {
        (
            format!("+{final_gems} Bonus Gems"),
            "Added directly to your Gem Vault for unlockable agents & cosmetics.".into(),
        )
    };

    let payload = json!({
        "headline": headline,
        "gemsAwarded": final_gems,
        "boostItem": boost_item,
        "streakFreezeGranted": streak_freeze_granted,
        "conversionNotice": conversion_notice,
    });
    conn.execute(
        "INSERT INTO chest_history (id, chest_source, rarity, reward_type, reward_payload_json, opened_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            Uuid::new_v4().to_string(),
            chest_source,
            rarity,
            final_reward_type,
            payload.to_string(),
            now
        ],
    )?;

    Ok(OpenChestRewardDto {
        chest_id: chest_id.to_string(),
        chest_source,
        chest_label,
        rarity: rarity.to_string(),
        reward_type: final_reward_type,
        gems_awarded: final_gems,
        boost_item,
        streak_freeze_granted,
        conversion_notice,
        headline,
        detail,
    })
}

// ============================================================================
// DATABASE PUBLIC GAMIFICATION OPERATIONS
// ============================================================================

impl Database {
    pub fn record_daily_completion(&self, kind: &str) -> AppResult<bool> {
        let conn = self.lock_conn()?;
        record_daily_completion_for_date(&conn, kind, local_today())
    }

    pub fn dismiss_streak_freeze_notice(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE user_profile SET last_freeze_notice_date = NULL WHERE id = 1",
            [],
        )?;
        Ok(())
    }

    pub fn get_gamification_state(&self) -> AppResult<GamificationStateDto> {
        let conn = self.lock_conn()?;
        let _ = resolve_active_boost_multiplier(&conn)?;
        let today = local_today();
        let notice = reconcile_streak_for_date(&conn, today)?;

        let (level, best_streak, last_streak_date): (i64, i64, Option<String>) = conn.query_row(
            "SELECT level, best_streak, last_streak_date FROM user_profile WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        // Pending unopened chests
        let mut chest_stmt = conn.prepare(
            "SELECT id, chest_source, label, milestone_level, created_at
             FROM pending_chests
             WHERE opened_at IS NULL
             ORDER BY created_at ASC",
        )?;
        let pending_chests: Vec<PendingChestDto> = chest_stmt
            .query_map([], |r| {
                Ok(PendingChestDto {
                    id: r.get(0)?,
                    chest_source: r.get(1)?,
                    label: r.get(2)?,
                    milestone_level: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        // Saved unconsumed boosts
        let mut inv_stmt = conn.prepare(
            "SELECT id, item_type, multiplier, duration_minutes, rarity, acquired_at
             FROM inventory_items
             WHERE consumed_at IS NULL
             ORDER BY acquired_at DESC",
        )?;
        let inventory_boosts: Vec<InventoryBoostDto> = inv_stmt
            .query_map([], |r| {
                let mult: f64 = r.get(2)?;
                let mins: i64 = r.get(3)?;
                Ok(InventoryBoostDto {
                    id: r.get(0)?,
                    item_type: r.get(1)?,
                    label: boost_label(mult, mins),
                    multiplier: mult,
                    duration_minutes: mins,
                    rarity: r.get(4)?,
                    acquired_at: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        // Unlocked item IDs
        let mut unl_stmt = conn.prepare("SELECT item_id FROM unlocked_items")?;
        let unlocked_item_ids: Vec<String> = unl_stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;

        // Recent chest history (last 8)
        let mut hist_stmt = conn.prepare(
            "SELECT id, chest_source, rarity, reward_type, reward_payload_json, opened_at
             FROM chest_history
             ORDER BY opened_at DESC
             LIMIT 8",
        )?;
        let recent_chests: Vec<ChestHistoryDto> = hist_stmt
            .query_map([], |r| {
                let payload_raw: String = r.get(4)?;
                let parsed: serde_json::Value =
                    serde_json::from_str(&payload_raw).unwrap_or_default();
                let summary = parsed
                    .get("headline")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Chest Reward")
                    .to_string();
                Ok(ChestHistoryDto {
                    id: r.get(0)?,
                    chest_source: r.get(1)?,
                    rarity: r.get(2)?,
                    reward_type: r.get(3)?,
                    reward_summary: summary,
                    opened_at: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let milestones = Self::build_level_milestones(&conn, level)?;

        // Monday..Sunday of current local week
        let weekday_idx = today.weekday().num_days_from_monday() as i64;
        let monday = today - Duration::days(weekday_idx);
        let mut week_activity = Vec::with_capacity(7);
        for offset in 0..7 {
            let d = date_str(monday + Duration::days(offset));
            let active: bool = conn
                .query_row(
                    "SELECT (lessons_completed + consolidations_completed > 0 OR streak_frozen > 0)
                     FROM daily_activity WHERE activity_date = ?1",
                    params![d],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(false);
            week_activity.push(active);
        }

        let completed_today = last_streak_date.as_deref() == Some(date_str(today).as_str());

        Ok(GamificationStateDto {
            pending_chests,
            inventory_boosts,
            unlocked_item_ids,
            shop_catalog: build_shop_catalog(),
            milestones,
            recent_chests,
            best_streak,
            streak_freeze_notice: notice,
            week_activity,
            completed_today,
        })
    }

    fn build_level_milestones(conn: &Connection, current_level: i64) -> AppResult<Vec<LevelMilestoneDto>> {
        let base_milestone = ((current_level / 5) * 5).max(5);
        let levels = [
            base_milestone.saturating_sub(5).max(5),
            base_milestone,
            base_milestone + 5,
            base_milestone + 10,
            base_milestone + 15,
        ];
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for lv in levels {
            if !seen.insert(lv) {
                continue;
            }
            let row: Option<(String, Option<String>)> = conn
                .query_row(
                    "SELECT id, opened_at FROM pending_chests
                     WHERE chest_source = 'level_milestone' AND milestone_level = ?1
                     LIMIT 1",
                    params![lv],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;

            let (status, pending_chest_id) = match row {
                Some((id, None)) => ("ready".to_string(), Some(id)),
                Some((_, Some(_))) => ("claimed".to_string(), None),
                None => {
                    if current_level >= lv {
                        ("claimed".to_string(), None)
                    } else {
                        ("locked".to_string(), None)
                    }
                }
            };

            let tier_label = if lv % 20 == 0 {
                "Legendary Milestone Chest"
            } else if lv % 10 == 0 {
                "Epic Milestone Chest"
            } else {
                "Level Milestone Chest"
            };
            out.push(LevelMilestoneDto {
                level: lv,
                label: tier_label.to_string(),
                status,
                pending_chest_id,
            });
        }
        Ok(out)
    }

    pub fn open_chest(&self, chest_id: &str) -> AppResult<OpenChestRewardDto> {
        let conn = self.lock_conn()?;
        let r1 = random_u64() % 100;
        let r2 = random_u64() % 3;
        open_chest_with_roll(&conn, chest_id, r1, r2)
    }

    pub fn activate_inventory_boost(&self, inventory_item_id: &str) -> AppResult<BootstrapState> {
        {
            let conn = self.lock_conn()?;
            let _ = resolve_active_boost_multiplier(&conn)?;

            let row: Option<(f64, i64, Option<String>)> = conn
                .query_row(
                    "SELECT multiplier, duration_minutes, consumed_at
                     FROM inventory_items WHERE id = ?1",
                    params![inventory_item_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;

            let (mult, mins, consumed_at) =
                row.ok_or_else(|| AppError::Validation("Boost item not found".into()))?;
            if consumed_at.is_some() {
                return Err(AppError::Validation("This boost has already been used".into()));
            }

            let (cur_mult, cur_exp_opt): (f64, Option<String>) = conn.query_row(
                "SELECT active_boost_multiplier, active_boost_expires_at FROM user_profile WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;

            let now = Utc::now();
            let base_time = cur_exp_opt
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.with_timezone(&Utc))
                .filter(|dt| *dt > now)
                .unwrap_or(now);

            let new_expires = base_time + Duration::minutes(mins);
            let new_mult = cur_mult.max(mult);
            let now_iso = now.to_rfc3339();

            conn.execute(
                "UPDATE inventory_items SET consumed_at = ?1 WHERE id = ?2",
                params![now_iso, inventory_item_id],
            )?;
            conn.execute(
                "UPDATE user_profile
                 SET active_boost_multiplier = ?1, active_boost_expires_at = ?2, updated_at = ?3
                 WHERE id = 1",
                params![new_mult, new_expires.to_rfc3339(), now_iso],
            )?;
        }
        self.get_bootstrap_state()
    }

    pub fn purchase_shop_item(&self, item_id: &str) -> AppResult<BootstrapState> {
        let catalog = build_shop_catalog();
        let item = catalog
            .into_iter()
            .find(|i| i.id == item_id)
            .ok_or_else(|| AppError::Validation(format!("Unknown shop item '{item_id}'")))?;

        {
            let conn = self.lock_conn()?;
            let (gems, streak_freezes): (i64, i64) = conn.query_row(
                "SELECT gems, streak_freezes FROM user_profile WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;

            if item.category != "consumable" {
                let already_owned: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM unlocked_items WHERE item_id = ?1)",
                    params![item.id],
                    |r| r.get(0),
                )?;
                if already_owned {
                    return Err(AppError::Validation("You already own this item".into()));
                }
            }

            if item.id == "streak_freeze" && streak_freezes >= 2 {
                return Err(AppError::Validation(
                    "Streak Freeze slots are already full (2/2)".into(),
                ));
            }

            if gems < item.price_gems {
                return Err(AppError::Validation(format!(
                    "Not enough Gems ({gems} available, {} required)",
                    item.price_gems
                )));
            }

            let now = Utc::now().to_rfc3339();
            conn.execute(
                "UPDATE user_profile SET gems = gems - ?1, updated_at = ?2 WHERE id = 1",
                params![item.price_gems, now],
            )?;

            match item.category.as_str() {
                "consumable" => {
                    if item.id == "streak_freeze" {
                        conn.execute(
                            "UPDATE user_profile SET streak_freezes = streak_freezes + 1, updated_at = ?1 WHERE id = 1",
                            params![now],
                        )?;
                    } else if let (Some(mult), Some(mins)) = (item.multiplier, item.duration_minutes)
                    {
                        let rarity = if mult >= 3.0 {
                            "epic"
                        } else if mult >= 2.0 {
                            "rare"
                        } else {
                            "common"
                        };
                        conn.execute(
                            "INSERT INTO inventory_items (id, item_type, multiplier, duration_minutes, rarity, acquired_at)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                            params![Uuid::new_v4().to_string(), item.id, mult, mins, rarity, now],
                        )?;
                    }
                }
                "student_agent" => {
                    conn.execute(
                        "INSERT OR IGNORE INTO unlocked_items (item_id, item_category, unlocked_at)
                         VALUES (?1, 'student_agent', ?2)",
                        params![item.id, now],
                    )?;
                    conn.execute(
                        "UPDATE user_profile SET active_student_agent_id = ?1, updated_at = ?2 WHERE id = 1",
                        params![item.id, now],
                    )?;
                }
                "mentor_agent" => {
                    conn.execute(
                        "INSERT OR IGNORE INTO unlocked_items (item_id, item_category, unlocked_at)
                         VALUES (?1, 'mentor_agent', ?2)",
                        params![item.id, now],
                    )?;
                    conn.execute(
                        "UPDATE user_profile SET active_mentor_agent_id = ?1, updated_at = ?2 WHERE id = 1",
                        params![item.id, now],
                    )?;
                }
                "avatar_cosmetic" => {
                    conn.execute(
                        "INSERT OR IGNORE INTO unlocked_items (item_id, item_category, unlocked_at)
                         VALUES (?1, 'avatar_cosmetic', ?2)",
                        params![item.id, now],
                    )?;
                }
                _ => {}
            }
        }

        self.get_bootstrap_state()
    }

    pub fn equip_agent(&self, role: &str, agent_id: &str) -> AppResult<BootstrapState> {
        {
            let conn = self.lock_conn()?;
            let expected_cat = match role {
                "student" => "student_agent",
                "mentor" => "mentor_agent",
                _ => return Err(AppError::Validation("Role must be 'student' or 'mentor'".into())),
            };

            let unlocked: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM unlocked_items WHERE item_id = ?1 AND item_category = ?2)",
                params![agent_id, expected_cat],
                |r| r.get(0),
            )?;
            if !unlocked {
                return Err(AppError::Validation(
                    "Unlock this agent in the Gem Shop before equipping".into(),
                ));
            }

            let now = Utc::now().to_rfc3339();
            if role == "student" {
                conn.execute(
                    "UPDATE user_profile SET active_student_agent_id = ?1, updated_at = ?2 WHERE id = 1",
                    params![agent_id, now],
                )?;
            } else {
                conn.execute(
                    "UPDATE user_profile SET active_mentor_agent_id = ?1, updated_at = ?2 WHERE id = 1",
                    params![agent_id, now],
                )?;
            }
        }
        self.get_bootstrap_state()
    }

    pub fn update_avatar_config(&self, config: AvatarConfig) -> AppResult<BootstrapState> {
        {
            let conn = self.lock_conn()?;
            let mut stmt = conn.prepare(
                "SELECT item_id FROM unlocked_items WHERE item_category = 'avatar_cosmetic'",
            )?;
            let owned: HashSet<String> = stmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<HashSet<_>, _>>()?;

            // Enforce lock only on catalog premium cosmetics
            let premium_ids: HashSet<String> = build_shop_catalog()
                .into_iter()
                .filter(|i| i.category == "avatar_cosmetic" && i.price_gems > 0)
                .map(|i| i.id)
                .collect();

            let check_slot = |slot: &str, val: &str| -> AppResult<()> {
                let key = format!("cosmetic:{slot}:{val}");
                if premium_ids.contains(&key) && !owned.contains(&key) {
                    return Err(AppError::Validation(format!(
                        "Unlock '{key}' with Gems before equipping"
                    )));
                }
                Ok(())
            };
            check_slot("glasses", &config.glasses)?;
            check_slot("hat", &config.hat)?;
            check_slot("outfit", &config.outfit)?;
            check_slot("deskPet", &config.desk_pet)?;
            check_slot("hairColor", &config.hair_color)?;
            check_slot("backdrop", &config.backdrop)?;

            let json_str = serde_json::to_string(&config)?;
            conn.execute(
                "UPDATE user_profile SET avatar_config_json = ?1, updated_at = ?2 WHERE id = 1",
                params![json_str, Utc::now().to_rfc3339()],
            )?;
        }
        self.get_bootstrap_state()
    }

    pub fn get_profile_stats(&self) -> AppResult<ProfileStatsDto> {
        let conn = self.lock_conn()?;
        let today = local_today();
        let _ = reconcile_streak_for_date(&conn, today)?;

        let (level, current_streak, best_streak): (i64, i64, i64) = conn.query_row(
            "SELECT level, streak_count, best_streak FROM user_profile WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        // Aggregate official 10 Chess.com ratings from lesson session_messages + consolidation_sessions
        let mut counts_map: HashMap<String, i64> = HashMap::new();
        {
            let mut stmt = conn.prepare(
                "SELECT chess_rating, COUNT(*)
                 FROM session_messages
                 WHERE sender_role = 'user' AND chess_rating IS NOT NULL
                 GROUP BY chess_rating",
            )?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
            for row in rows {
                let (rating, cnt) = row?;
                *counts_map.entry(rating).or_insert(0) += cnt;
            }
        }
        {
            let mut stmt = conn.prepare("SELECT messages_json FROM consolidation_sessions")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            for row in rows {
                let raw = row?;
                if let Ok(msgs) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
                    for m in msgs {
                        if m.get("senderRole").and_then(|v| v.as_str()) == Some("user") {
                            if let Some(r_id) = m.get("chessRating").and_then(|v| v.as_str()) {
                                *counts_map.entry(r_id.to_string()).or_insert(0) += 1;
                            }
                        }
                    }
                }
            }
        }

        let rating_order = [
            "brilliant",
            "great",
            "tricky",
            "best",
            "excellent",
            "good",
            "book",
            "inaccuracy",
            "mistake",
            "blunder",
        ];
        let mut total_explanations_graded = 0i64;
        let rating_counts: Vec<RatingCountDto> = rating_order
            .iter()
            .map(|id| {
                let count = *counts_map.get(*id).unwrap_or(&0);
                total_explanations_graded += count;
                RatingCountDto {
                    rating_id: (*id).to_string(),
                    count,
                }
            })
            .collect();

        let (total_lessons_completed, total_consolidations_completed): (i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(lessons_completed), 0), COALESCE(SUM(consolidations_completed), 0)
                 FROM daily_activity",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;

        // Build 10-week (70-day) calendar ending today
        let mut activity_map: HashMap<String, (i64, bool)> = HashMap::new();
        {
            let start_str = date_str(today - Duration::days(69));
            let mut stmt = conn.prepare(
                "SELECT activity_date, lessons_completed + consolidations_completed, streak_frozen
                 FROM daily_activity
                 WHERE activity_date >= ?1",
            )?;
            let rows = stmt.query_map(params![start_str], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)? != 0,
                ))
            })?;
            for row in rows {
                let (d, sessions, frozen) = row?;
                activity_map.insert(d, (sessions, frozen));
            }
        }

        let mut calendar_days = Vec::with_capacity(70);
        for offset in (0..70).rev() {
            let d = date_str(today - Duration::days(offset));
            let (sessions, frozen) = activity_map.get(&d).copied().unwrap_or((0, false));
            let lvl = if sessions >= 3 {
                3
            } else if sessions == 2 {
                2
            } else if sessions == 1 {
                1
            } else {
                0
            };
            calendar_days.push(StreakCalendarDayDto {
                date: d,
                level: lvl,
                frozen,
                sessions,
            });
        }

        let milestones = Self::build_level_milestones(&conn, level)?;
        let mut unl_stmt = conn.prepare("SELECT item_id FROM unlocked_items")?;
        let unlocked_item_ids: Vec<String> = unl_stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(ProfileStatsDto {
            total_explanations_graded,
            total_lessons_completed,
            total_consolidations_completed,
            current_streak,
            best_streak,
            rating_counts,
            calendar_days,
            milestones,
            unlocked_item_ids,
        })
    }
}

use chrono::Datelike;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_streak_increments_once_per_day_grants_chest_and_auto_freezes_missed_day() {
        let db = Database::open_in_memory().unwrap();
        let day1 = NaiveDate::from_ymd_opt(2026, 6, 10).unwrap();
        let day2 = NaiveDate::from_ymd_opt(2026, 6, 11).unwrap();
        let day4 = NaiveDate::from_ymd_opt(2026, 6, 13).unwrap(); // Missed June 12!

        {
            let conn = db.lock_conn().unwrap();
            // Day 1 completion -> streak = 1 + Daily Chest granted
            let inc1 = record_daily_completion_for_date(&conn, "lesson", day1).unwrap();
            assert!(inc1);
            // Second completion same day -> does NOT double-increment streak
            let inc1_again = record_daily_completion_for_date(&conn, "consolidation", day1).unwrap();
            assert!(!inc1_again);

            // Day 2 completion -> streak = 2
            let inc2 = record_daily_completion_for_date(&conn, "consolidation", day2).unwrap();
            assert!(inc2);

            // Equip 1 Streak Freeze
            conn.execute("UPDATE user_profile SET streak_freezes = 1 WHERE id = 1", [])
                .unwrap();

            // Launch on Day 4 (missed 1 day: June 12) -> auto-consumes 1 Streak Freeze!
            let notice = reconcile_streak_for_date(&conn, day4).unwrap();
            assert!(notice.is_some());
            let (streak, freezes): (i64, i64) = conn
                .query_row(
                    "SELECT streak_count, streak_freezes FROM user_profile WHERE id = 1",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap();
            assert_eq!(streak, 2);
            assert_eq!(freezes, 0);
        }

        let g = db.get_gamification_state().unwrap();
        assert!(!g.pending_chests.is_empty());
        assert_eq!(g.best_streak, 2);
    }

    #[test]
    fn chest_loot_boost_activation_and_two_of_two_freeze_conversion_work() {
        let db = Database::open_in_memory().unwrap();

        // Give user 2/2 Streak Freezes + a test chest
        let chest_id = Uuid::new_v4().to_string();
        let chest_id2 = Uuid::new_v4().to_string();
        {
            let conn = db.lock_conn().unwrap();
            conn.execute("UPDATE user_profile SET streak_freezes = 2 WHERE id = 1", [])
                .unwrap();
            conn.execute(
                "INSERT INTO pending_chests (id, chest_source, label, created_at)
                 VALUES (?1, 'daily_streak', 'Test Rare Chest', ?2)",
                params![chest_id, Utc::now().to_rfc3339()],
            )
            .unwrap();
            // Force Rare roll (60) + sub_roll 2 (Streak Freeze) -> should auto-convert to +120 Gems!
            let reward = open_chest_with_roll(&conn, &chest_id, 60, 2).unwrap();
            assert_eq!(reward.rarity, "rare");
            assert_eq!(reward.reward_type, "streak_freeze_converted");
            assert_eq!(reward.gems_awarded, 120);
            assert!(reward.conversion_notice.is_some());

            // Now force Epic Boost roll (90)
            conn.execute(
                "INSERT INTO pending_chests (id, chest_source, label, created_at)
                 VALUES (?1, 'level_milestone', 'Level 5 Milestone Chest', ?2)",
                params![chest_id2, Utc::now().to_rfc3339()],
            )
            .unwrap();
            let epic = open_chest_with_roll(&conn, &chest_id2, 90, 0).unwrap();
            assert_eq!(epic.rarity, "epic");
            let boost = epic.boost_item.expect("Epic chest should drop 3x boost");
            assert_eq!(boost.multiplier, 3.0);
        }

        // Activate the 3x boost from inventory and confirm XP & Gems multiply by 3x!
        let g = db.get_gamification_state().unwrap();
        let boost_id = g.inventory_boosts[0].id.clone();
        let after_act = db.activate_inventory_boost(&boost_id).unwrap();
        assert_eq!(after_act.profile.active_boost_multiplier, 3.0);
        assert!(after_act.profile.active_boost_expires_at.is_some());

        let gems_before = after_act.profile.gems;
        let (xp_gained, gems_gained) = db.award_xp_and_gems(10, 20).unwrap();
        assert_eq!(xp_gained, 30);
        assert_eq!(gems_gained, 60);
        assert_eq!(db.get_bootstrap_state().unwrap().profile.gems, gems_before + 60);
    }

    #[test]
    fn crossing_level_five_grants_milestone_chest_and_shop_equips_agent() {
        let db = Database::open_in_memory().unwrap();
        // Award enough XP to jump past Level 5 (100 + 254 + 440 + 649 = 1443 XP)
        let _ = db.award_xp_and_gems(1600, 300).unwrap();
        let boot = db.get_bootstrap_state().unwrap();
        assert!(boot.profile.level >= 5);

        let g = db.get_gamification_state().unwrap();
        assert!(g
            .pending_chests
            .iter()
            .any(|c| c.chest_source == "level_milestone" && c.milestone_level == Some(5)));

        // Buy Quacksworth (150 gems) -> automatically unlocked & equipped
        let after_buy = db.purchase_shop_item("quacksworth").unwrap();
        assert_eq!(after_buy.profile.active_student_agent_id, "quacksworth");

        // Equip back to Alex
        let after_equip = db.equip_agent("student", "alex").unwrap();
        assert_eq!(after_equip.profile.active_student_agent_id, "alex");

        // Update avatar config
        let mut cfg = AvatarConfig::default();
        cfg.hair_style = "quiff".into();
        cfg.skin = "medium".into();
        let after_av = db.update_avatar_config(cfg).unwrap();
        assert_eq!(after_av.profile.avatar_config.hair_style, "quiff");
        assert_eq!(after_av.profile.avatar_config.skin, "medium");
    }
}
