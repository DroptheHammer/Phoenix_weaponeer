//! Delivery profile library.
//!
//! A profile is a named, pre-weaponeered way of delivering a class of weapon
//! from a specific aircraft — "30° Dive CCIP", "DTOS 20°", "Manual dive,
//! 105 mils". The pilot picks one; the tool fills the attack in.
//!
//! Two sources, merged by `id` with the user's winning:
//! - **Bundled**: `resources/profiles/<aircraftId>.json`, embedded at compile
//!   time so there is no resource path to get wrong on any platform.
//! - **Squadron overrides**: `<app data>/profiles/*.json`, the same shape.
//!   This is how a pilot flips `verified` after flying a profile, or adds one.
//!
//! Every profile is validated on load. A bad bundled file fails the Rust test
//! suite; a bad user file is reported to the UI as a warning, never dropped
//! silently.
//!
//! Every altitude in `params` is ft AGL over the target.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub const GEOMETRIES: &[&str] = &["level", "dive", "popup", "loft"];
pub const DELIVERY_MODES: &[&str] = &["CCIP", "CCRP", "AUTO", "DTOS", "MAN", "LABS", "LADD", "VIS"];
pub const WEAPON_CLASSES: &[&str] = &["bomb_ld", "bomb_hd", "lgb", "jdam", "rocket", "gun", "cluster", "agm"];

/// Bundled profile files. Adding an aircraft means adding a line here and a
/// file next to the others; the tests check every entry. The files stay in
/// `src-tauri/resources/profiles`, where geo-check and the docs expect them.
pub const BUNDLED: &[(&str, &str)] = &[
    // Modern
    ("f16c", include_str!("../../../src-tauri/resources/profiles/f16c.json")),
    ("f18c", include_str!("../../../src-tauri/resources/profiles/f18c.json")),
    ("a10c", include_str!("../../../src-tauri/resources/profiles/a10c.json")),
    ("f15e", include_str!("../../../src-tauri/resources/profiles/f15e.json")),
    // Vietnam era — manual sights, dive toss, LABS
    ("f4e", include_str!("../../../src-tauri/resources/profiles/f4e.json")),
    ("a4ec", include_str!("../../../src-tauri/resources/profiles/a4ec.json")),
    ("f5e", include_str!("../../../src-tauri/resources/profiles/f5e.json")),
    // 1980s
    ("f14", include_str!("../../../src-tauri/resources/profiles/f14.json")),
    ("f1", include_str!("../../../src-tauri/resources/profiles/f1.json")),
    ("av8b", include_str!("../../../src-tauri/resources/profiles/av8b.json")),
];

/// Fixed-sight setting for the manual deliveries.
///
/// Unlike the profile around it, this keeps snake_case keys: the bundled files
/// and `SightSetting` in `src/types/profile.types.ts` both say `depression_mils`.
/// A `rename_all = "camelCase"` here once made serde drop every bundled value
/// without a word, so no sight number reached a card. `depressionMils` is still
/// read, for a squadron file written that way; any other key is an error.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SightSetting {
    #[serde(default, alias = "depressionMils")]
    pub depression_mils: Option<f64>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// Mirrors `DeliveryProfile` in `src/types/profile.types.ts`.
///
/// `deny_unknown_fields` so a typo in a squadron file ("verfied") is an error
/// rather than a silently ignored key.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeliveryProfile {
    pub id: String,
    pub aircraft_id: String,
    pub name: String,
    #[serde(default)]
    pub summary: Option<String>,
    pub geometry: String,
    pub delivery_mode: String,
    pub weapon_classes: Vec<String>,
    /// Geometry-specific numbers; validated per geometry in `validate`
    pub params: Value,
    #[serde(default)]
    pub sight: Option<SightSetting>,
    #[serde(default)]
    pub procedure: Vec<String>,
    /// Weapon classes this is the go-to profile for; a subset of `weapon_classes`
    #[serde(default)]
    pub default_for: Vec<String>,
    pub source: String,
    pub verified: bool,
    #[serde(default)]
    pub verified_by: Option<String>,
    #[serde(default)]
    pub verified_on: Option<String>,
}

/// What the frontend receives.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileLibrary {
    pub profiles: Vec<DeliveryProfile>,
    /// User files that could not be read, with the reason
    pub warnings: Vec<String>,
}

fn num(params: &Value, key: &str) -> Result<f64, String> {
    params
        .get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("params.{key} missing or not a number"))
}

fn opt_num(params: &Value, key: &str) -> Result<Option<f64>, String> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => num(params, key).map(Some),
    }
}

impl DeliveryProfile {
    /// Structural and numeric sanity. Weapon-specific floors (min release
    /// altitude, frag) are applied when an attack is built, because a profile
    /// covers a class of weapons, not one weapon.
    pub fn validate(&self) -> Result<(), String> {
        let fail = |msg: String| Err(format!("profile '{}': {msg}", self.id));

        if !self.id.starts_with(&format!("{}.", self.aircraft_id)) {
            return fail(format!("id must start with '{}.'", self.aircraft_id));
        }
        if self.name.trim().is_empty() {
            return fail("name is empty".into());
        }
        if !GEOMETRIES.contains(&self.geometry.as_str()) {
            return fail(format!("unknown geometry '{}' (expected one of {GEOMETRIES:?})", self.geometry));
        }
        if !DELIVERY_MODES.contains(&self.delivery_mode.as_str()) {
            return fail(format!("unknown deliveryMode '{}' (expected one of {DELIVERY_MODES:?})", self.delivery_mode));
        }
        if self.weapon_classes.is_empty() {
            return fail("weaponClasses is empty".into());
        }
        for class in &self.weapon_classes {
            if !WEAPON_CLASSES.contains(&class.as_str()) {
                return fail(format!("unknown weapon class '{class}' (expected one of {WEAPON_CLASSES:?})"));
            }
        }
        for class in &self.default_for {
            if !self.weapon_classes.contains(class) {
                return fail(format!("defaultFor lists '{class}', which is not in weaponClasses"));
            }
        }
        if self.source.trim().is_empty() {
            return fail("source is empty — say where the numbers came from".into());
        }
        if self.verified && self.verified_by.is_none() {
            return fail("verified profiles must say who verified them (verifiedBy)".into());
        }
        if let Some(sight) = &self.sight {
            if let Some(mils) = sight.depression_mils {
                if !(0.0..=400.0).contains(&mils) {
                    return fail(format!("sight.depression_mils {mils} is not a plausible depression"));
                }
            }
        }

        let p = &self.params;
        let positive = |key: &str| -> Result<f64, String> {
            let v = num(p, key)?;
            if v <= 0.0 {
                return Err(format!("params.{key} must be positive, got {v}"));
            }
            Ok(v)
        };
        let dive_angle = |key: &str| -> Result<f64, String> {
            let v = num(p, key)?;
            if !(5.0..=75.0).contains(&v) {
                return Err(format!("params.{key} {v}° is outside 5–75°"));
            }
            Ok(v)
        };

        // Optional, dive and level: the speed on the gauge. It wins over the true airspeed.
        let gauge_speed = || -> Result<(), String> {
            match opt_num(p, "releaseSpeed_kias")? {
                Some(v) if !(150.0..=700.0).contains(&v) => Err(format!("params.releaseSpeed_kias {v} is outside 150–700 kt")),
                _ => Ok(()),
            }
        };

        let result: Result<(), String> = (|| {
            // Any visual profile may anchor its run-in: a round action range and check turn.
            if let Some(range) = opt_num(p, "actionRange_nm")? {
                if !(1.0..=20.0).contains(&range) {
                    return Err(format!("params.actionRange_nm {range} is outside 1–20 nm"));
                }
            }
            if let Some(turn) = opt_num(p, "offsetAngle_deg")? {
                if !(0.0..=90.0).contains(&turn) {
                    return Err(format!("params.offsetAngle_deg {turn}° is outside 0–90°"));
                }
            }
            match self.geometry.as_str() {
                "level" => {
                    positive("releaseAltitude_ft")?;
                    positive("releaseSpeed_ktas")?;
                    gauge_speed()?;
                }
                "dive" => {
                    let roll_in = positive("rollInAltitude_ft")?;
                    let release = positive("releaseAltitude_ft")?;
                    dive_angle("diveAngle_deg")?;
                    positive("releaseSpeed_ktas")?;
                    gauge_speed()?;
                    if roll_in <= release {
                        return Err(format!("roll-in {roll_in} ft is not above release {release} ft"));
                    }
                    if let Some(g) = opt_num(p, "pulloutG")? {
                        if !(1.0..=9.0).contains(&g) {
                            return Err(format!("params.pulloutG {g} is outside 1–9"));
                        }
                    }
                }
                // The handbook's inputs (docs/DELIVERY_PLANNING.md): dive angle
                // and release floor; apex, pull-down and pop distance are derived
                // in the frontend at auto-build time, so they are not stored here.
                "popup" => {
                    let run_in = num(p, "runInAltitude_ft")?;
                    positive("runInSpeed_ktas")?;
                    dive_angle("diveAngle_deg")?;
                    let release = positive("releaseAltitude_ft")?;
                    let hard_deck = num(p, "minAltitude_ft")?;
                    if run_in < 0.0 || hard_deck < 0.0 {
                        return Err("run-in and hard deck must not be negative".into());
                    }
                    if release <= run_in {
                        return Err(format!("release {release} ft is not above run-in {run_in} ft"));
                    }
                    if let Some(t) = opt_num(p, "trackingTime_s")? {
                        if !(1.0..=15.0).contains(&t) {
                            return Err(format!("params.trackingTime_s {t} is outside 1–15 s"));
                        }
                    }
                    if let Some(g) = opt_num(p, "pullG")? {
                        if !(1.0..=9.0).contains(&g) {
                            return Err(format!("params.pullG {g} is outside 1–9"));
                        }
                    }
                }
                "loft" => {
                    // Pull-up range and release altitude are derived from these
                    // (docs/DELIVERY_PLANNING.md, "Loft and LABS"). A squadron
                    // file written before that may still carry them: accepted
                    // and ignored.
                    num(p, "ingressAltitude_ft")?;
                    positive("ingressSpeed_ktas")?;
                    let angle = num(p, "pullUpAngle_deg")?;
                    if !(10.0..=60.0).contains(&angle) {
                        return Err(format!("params.pullUpAngle_deg {angle}° is outside 10–60°"));
                    }
                    if let Some(g) = opt_num(p, "pullG")? {
                        if !(1.5..=9.0).contains(&g) {
                            return Err(format!("params.pullG {g} is outside 1.5–9"));
                        }
                    }
                }
                _ => unreachable!("geometry checked above"),
            }
            Ok(())
        })();

        result.or_else(|msg| fail(msg))
    }
}

/// Parse and validate one JSON file's worth of profiles.
fn parse_file(label: &str, json: &str) -> Result<Vec<DeliveryProfile>, String> {
    let list: Vec<DeliveryProfile> =
        serde_json::from_str(json).map_err(|e| format!("{label}: {e}"))?;
    for profile in &list {
        profile.validate().map_err(|e| format!("{label}: {e}"))?;
    }
    Ok(list)
}

/// Every bundled profile. Fails if any file is malformed — the tests keep it that way.
pub fn bundled_profiles() -> Result<Vec<DeliveryProfile>, String> {
    let mut all = Vec::new();
    for (aircraft, json) in BUNDLED {
        let label = format!("bundled profiles/{aircraft}.json");
        let list = parse_file(&label, json)?;
        for profile in &list {
            if profile.aircraft_id != *aircraft {
                return Err(format!(
                    "{label}: profile '{}' says aircraftId '{}' but lives in the {aircraft} file",
                    profile.id, profile.aircraft_id
                ));
            }
        }
        all.extend(list);
    }
    Ok(all)
}

/// One squadron profile file as read from disk: its file name, and its text
/// or the reason it could not be read. The desktop app reads the folder; the
/// core only ever sees what was read.
pub struct UserFile {
    pub name: String,
    pub contents: Result<String, String>,
}

/// The squadron's own profiles. A file that cannot be read becomes a warning;
/// the rest still load. Files are taken in name order.
pub fn user_profiles(mut files: Vec<UserFile>) -> (Vec<DeliveryProfile>, Vec<String>) {
    let mut profiles = Vec::new();
    let mut warnings = Vec::new();
    files.sort_by(|a, b| a.name.cmp(&b.name));

    for file in files {
        match file.contents {
            Ok(json) => match parse_file(&file.name, &json) {
                Ok(list) => profiles.extend(list),
                Err(e) => warnings.push(e),
            },
            Err(e) => warnings.push(format!("{}: {e}", file.name)),
        }
    }
    (profiles, warnings)
}

/// User profiles replace bundled ones with the same id; new ids are appended.
pub fn merge(bundled: Vec<DeliveryProfile>, user: Vec<DeliveryProfile>) -> Vec<DeliveryProfile> {
    let mut by_id: HashMap<String, usize> = HashMap::new();
    let mut merged = bundled;
    for (i, profile) in merged.iter().enumerate() {
        by_id.insert(profile.id.clone(), i);
    }
    for profile in user {
        match by_id.get(&profile.id) {
            Some(&i) => merged[i] = profile,
            None => {
                by_id.insert(profile.id.clone(), merged.len());
                merged.push(profile);
            }
        }
    }
    merged
}

/// The whole library as the frontend sees it.
pub fn load_all(user_files: Vec<UserFile>) -> Result<ProfileLibrary, String> {
    let bundled = bundled_profiles()?;
    let (user, warnings) = user_profiles(user_files);
    Ok(ProfileLibrary {
        profiles: merge(bundled, user),
        warnings,
    })
}

/// Written into the user profiles folder the first time it is created, so a
/// squadron member who opens it knows what the files are.
pub const USER_DIR_README: &str = "\
Phoenix Weaponeer — squadron delivery profiles

Any *.json file in this folder is loaded on startup and merged with the
bundled library. A profile here with the same \"id\" as a bundled one
REPLACES it — that is how you fix a number or mark one verified after
flying it:

  \"verified\": true, \"verifiedBy\": \"Callsign\", \"verifiedOn\": \"2026-09-05\"

Each file is a JSON array of profiles. Copy one out of the app's bundled
set as a starting point (see docs/archive/REVAMP_PLAN.md in the project for the
field list). Every altitude is feet AGL over the target.

A file that cannot be read is reported in the app; nothing loads from it.
";

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_bundled_file_parses_and_validates() {
        let all = bundled_profiles().expect("bundled profiles must be valid");
        assert!(!all.is_empty());
        let mut ids = HashSet::new();
        for p in &all {
            assert!(ids.insert(p.id.clone()), "duplicate profile id {}", p.id);
            assert!(!p.verified, "{}: nothing ships verified until a pilot flies it", p.id);
        }
    }

    #[test]
    fn every_bundled_aircraft_exists_in_the_reference_data() {
        let known: HashSet<String> =
            crate::refdata::reference().get_all_aircraft().into_iter().map(|a| a.id).collect();
        for (aircraft, _) in BUNDLED {
            assert!(known.contains(*aircraft), "no aircraft row with id '{aircraft}' — add it to data/reference.json");
        }
    }

    /// Whether a weapon row is of a profile weapon class. The same join as
    /// `weaponClassOf` in `src/lib/weaponClass.ts`, high-drag name test included
    /// (the TypeScript says `/\bAIR\b|Snakeye|\bSE\b|Retard|High.?Drag|\bHD\b/i`).
    fn weapon_is_of_class(w: &crate::refdata::Weapon, class: &str) -> bool {
        let lower = w.name.to_ascii_lowercase();
        let high_drag = lower.split(|c: char| !c.is_ascii_alphanumeric()).any(|t| t == "air" || t == "se" || t == "hd")
            || lower.contains("snakeye")
            || lower.contains("retard")
            || lower.replace(['-', ' '], "").contains("highdrag");
        match class {
            "gun" | "rocket" => w.category == class,
            "bomb_ld" => w.category == "bomb_unguided" && !high_drag,
            "bomb_hd" => w.category == "bomb_unguided" && high_drag,
            "lgb" => w.category == "bomb_guided" && w.guidance != "gps",
            "jdam" => w.category == "bomb_gps" || (w.category == "bomb_guided" && w.guidance == "gps"),
            "cluster" => w.category == "cluster",
            "agm" => w.category == "missile_agm" || w.category == "standoff",
            other => panic!("unknown weapon class {other}"),
        }
    }

    /// A profile nobody can pick is dead weight: auto-build only offers a
    /// profile when the chosen weapon is of one of its classes. The strafe and
    /// rocket profiles shipped for months with no gun or rocket in the weapons
    /// table. Guns and rockets are aircraft-specific, so each must also be
    /// mapped to the aircraft that flies the profile. (Bombs and missiles are
    /// checked per aircraft too, in
    /// `every_weapon_class_an_aircrafts_profiles_need_is_one_it_carries`.)
    #[test]
    fn every_weapon_class_a_profile_needs_has_a_weapon_to_choose() {
        let weapons = crate::refdata::reference().get_all_weapons();
        for p in bundled_profiles().unwrap() {
            for class in &p.weapon_classes {
                let fired = class == "gun" || class == "rocket";
                let category_ok = |w: &crate::refdata::Weapon| {
                    weapon_is_of_class(w, class) && (!fired || w.carried_by.contains(&p.aircraft_id))
                };
                assert!(
                    weapons.iter().any(category_ok),
                    "{} needs a {class} weapon{} — none in the reference data",
                    p.id,
                    if fired { format!(" carried by {}", p.aircraft_id) } else { String::new() }
                );
            }
        }
    }

    /// The profile classes an aircraft's profiles name that the aircraft carries
    /// no weapon of. Every one of them is a profile nobody on that aircraft can
    /// pick. They are written out here rather than skipped: a gap that closes
    /// (a row is added) must come off this list, and a new gap must go on it on
    /// purpose, so the list can never go stale in either direction.
    ///
    /// The list has been empty since 2026-10-03, when the cluster and SAMP rows
    /// went into the reference data and closed the seven gaps it held:
    /// - Cluster on the F/A-18C, A-4E-C, F-5E, F-14, Mirage F1 and AV-8B: the
    ///   Mk-20 Rockeye (all but the F-5E and Mirage F1), the CBU-99 (F/A-18C,
    ///   F-14, AV-8B), the CBU-52B (F-5E) and the BLG-66 Belouga (Mirage F1).
    /// - High-drag bombs on the Mirage F1: the SAMP-250 HD and SAMP-400 HD. The
    ///   module still carries no Mk-82 AIR or Snakeye; its high-drag bombs are
    ///   the French ones.
    ///
    /// Keep the constant and the test: a gap that opens later (a new aircraft or
    /// profile class) is listed here on purpose, with what would close it.
    const KNOWN_CLASS_GAPS: &[(&str, &str)] = &[];

    #[test]
    fn every_weapon_class_an_aircrafts_profiles_need_is_one_it_carries() {
        let weapons = crate::refdata::reference().get_all_weapons();
        let mut needed: HashSet<(String, String)> = HashSet::new();
        for p in bundled_profiles().unwrap() {
            for class in &p.weapon_classes {
                needed.insert((p.aircraft_id.clone(), class.clone()));
            }
        }
        let mut problems: Vec<String> = Vec::new();
        for (aircraft, class) in &needed {
            let carried = weapons.iter().any(|w| w.carried_by.contains(aircraft) && weapon_is_of_class(w, class));
            let listed = KNOWN_CLASS_GAPS.contains(&(aircraft.as_str(), class.as_str()));
            match (carried, listed) {
                (false, false) => problems.push(format!(
                    "{aircraft} has profiles for {class} but carries no {class} weapon: add a row, or list the gap"
                )),
                (true, true) => problems.push(format!(
                    "{aircraft}/{class} is listed as a gap, but {aircraft} carries a {class} weapon: take it off the list"
                )),
                _ => {}
            }
        }
        for (aircraft, class) in KNOWN_CLASS_GAPS {
            if !needed.contains(&(aircraft.to_string(), class.to_string())) {
                problems.push(format!("{aircraft}/{class} is listed as a gap, but no {aircraft} profile uses {class}"));
            }
        }
        problems.sort();
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    /// Weapons that only work dropped low and level (`LEVEL_ONLY_WEAPON_IDS` in
    /// `src/lib/weaponClass.ts`, kept in step by hand): the planner offers their
    /// attacks level profiles only, so every aircraft that carries one needs a
    /// level profile for its class, or the attack cannot be built at all.
    #[test]
    fn every_level_only_weapon_has_a_level_profile_on_each_carrier() {
        const LEVEL_ONLY_WEAPON_IDS: &[&str] = &["blu107"];
        let weapons = crate::refdata::reference().get_all_weapons();
        let profiles = bundled_profiles().unwrap();
        let mut problems: Vec<String> = Vec::new();
        for id in LEVEL_ONLY_WEAPON_IDS {
            let w = weapons.iter().find(|w| w.id == *id).unwrap_or_else(|| panic!("{id} has no row"));
            assert!(!w.carried_by.is_empty(), "{id} is carried by nobody");
            for aircraft in &w.carried_by {
                let has_level = profiles.iter().any(|p| {
                    &p.aircraft_id == aircraft
                        && p.geometry == "level"
                        && p.weapon_classes.iter().any(|c| weapon_is_of_class(w, c))
                });
                if !has_level {
                    problems.push(format!("{aircraft} carries {id} but has no level profile for its class"));
                }
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    /// A bomb's profile class comes from its name (`weaponClassOf` in the
    /// TypeScript, `weapon_is_of_class` here), so a reworded row would quietly move
    /// it to another class. The bombs added 2026-11-13: the Snakeye, the AIR and
    /// the "retarded" Durandal are high-drag (the user chose that for the
    /// Durandal), the rest of the unguided ones are low-drag, and the CBUs and the
    /// BL-755 are clusters (the CBU-103 and CBU-105 are not guided bombs: their
    /// WCMD kit is an INS tail kit and the rows say guidance none).
    #[test]
    fn the_new_bomb_rows_are_classed_by_their_names() {
        let expect: &[(&str, &str)] = &[
            ("mk81", "bomb_ld"),
            ("mk81se", "bomb_hd"),
            ("mk83", "bomb_ld"),
            ("mk83air", "bomb_hd"),
            ("br250", "bomb_ld"),
            ("br500", "bomb_ld"),
            ("blu107", "bomb_hd"),
            ("cbu103", "cluster"),
            ("cbu105", "cluster"),
            ("bl755", "cluster"),
            ("cbu1a", "cluster"),
            ("cbu2a", "cluster"),
            ("cbu2ba", "cluster"),
        ];
        let classes = ["bomb_ld", "bomb_hd", "lgb", "jdam", "cluster", "agm", "gun", "rocket"];
        for (id, class) in expect {
            let w = crate::refdata::reference().get_weapon_by_id(id).unwrap_or_else(|| panic!("no weapon row {id}"));
            let got: Vec<&str> = classes.iter().copied().filter(|c| weapon_is_of_class(&w, c)).collect();
            assert_eq!(got, vec![*class], "{id} ({}) is classed as {got:?}", w.name);
        }
    }

    /// Auto-build picks "the default for this class"; two of them would make
    /// that pick arbitrary. And every class an aircraft's profiles mention
    /// should have one, or auto-build silently falls back to "whichever came
    /// first in the file".
    #[test]
    fn exactly_one_default_per_weapon_class_per_aircraft() {
        let all = bundled_profiles().unwrap();
        let mut defaults: HashMap<(String, String), String> = HashMap::new();
        let mut mentioned: HashSet<(String, String)> = HashSet::new();
        for p in &all {
            for class in &p.weapon_classes {
                mentioned.insert((p.aircraft_id.clone(), class.clone()));
            }
            for class in &p.default_for {
                let key = (p.aircraft_id.clone(), class.clone());
                if let Some(other) = defaults.insert(key, p.id.clone()) {
                    panic!("{} and {} are both default for {}/{}", other, p.id, p.aircraft_id, class);
                }
            }
        }
        for (aircraft, class) in &mentioned {
            assert!(
                defaults.contains_key(&(aircraft.clone(), class.clone())),
                "{aircraft} has profiles for {class} but none is defaultFor it"
            );
        }
    }

    #[test]
    fn user_override_replaces_bundled_by_id() {
        let bundled = bundled_profiles().unwrap();
        let mut edited = bundled[0].clone();
        edited.name = "Squadron edit".into();
        edited.verified = true;
        edited.verified_by = Some("Viper 1-1".into());

        let files = vec![
            UserFile {
                name: "squadron.json".into(),
                contents: Ok(serde_json::to_string(&vec![edited.clone()]).unwrap()),
            },
            UserFile { name: "broken.json".into(), contents: Ok("{ not json".into()) },
            UserFile { name: "locked.json".into(), contents: Err("permission denied".into()) },
        ];

        let library = load_all(files).unwrap();

        assert_eq!(library.profiles.len(), bundled.len(), "an override must replace, not duplicate");
        let replaced = library.profiles.iter().find(|p| p.id == edited.id).unwrap();
        assert_eq!(replaced.name, "Squadron edit");
        assert!(replaced.verified);
        assert_eq!(library.warnings.len(), 2, "both bad files must be reported");
        assert!(library.warnings[0].starts_with("broken.json"), "in name order");
        assert_eq!(library.warnings[1], "locked.json: permission denied");
    }

    #[test]
    fn typos_and_bad_numbers_are_rejected() {
        let base = serde_json::json!({
            "id": "f16c.test", "aircraftId": "f16c", "name": "T", "geometry": "dive",
            "deliveryMode": "CCIP", "weaponClasses": ["bomb_ld"],
            "params": { "rollInAltitude_ft": 8000, "diveAngle_deg": 30, "releaseAltitude_ft": 4500, "releaseSpeed_ktas": 450 },
            "source": "test", "verified": false
        });

        let mut typo = base.clone();
        typo["verfied"] = serde_json::json!(false);
        assert!(serde_json::from_value::<DeliveryProfile>(typo).is_err(), "unknown field must be rejected");

        let mut inverted = base.clone();
        inverted["params"]["rollInAltitude_ft"] = serde_json::json!(3000);
        let p: DeliveryProfile = serde_json::from_value(inverted).unwrap();
        assert!(p.validate().unwrap_err().contains("not above release"));

        let mut wrong_file = base.clone();
        wrong_file["weaponClasses"] = serde_json::json!(["dumb"]);
        let p: DeliveryProfile = serde_json::from_value(wrong_file).unwrap();
        assert!(p.validate().unwrap_err().contains("unknown weapon class"));

        let ok: DeliveryProfile = serde_json::from_value(base).unwrap();
        ok.validate().unwrap();
    }

    /// A loft states the run-in, the loft angle and the G; the pull-up range
    /// and release altitude are derived. An older squadron file that still
    /// carries them loads, and a G no pull can fly does not.
    #[test]
    fn a_loft_needs_only_its_inputs_and_a_flyable_g() {
        let base = serde_json::json!({
            "id": "f16c.test.loft", "aircraftId": "f16c", "name": "T", "geometry": "loft",
            "deliveryMode": "CCRP", "weaponClasses": ["bomb_ld"],
            "params": { "ingressAltitude_ft": 500, "ingressSpeed_ktas": 520, "pullUpAngle_deg": 30 },
            "source": "test", "verified": false
        });
        let p: DeliveryProfile = serde_json::from_value(base.clone()).unwrap();
        p.validate().unwrap();

        let mut legacy = base.clone();
        legacy["params"]["pullUpDistance_nm"] = serde_json::json!(4);
        legacy["params"]["releaseAltitude_ft"] = serde_json::json!(3500);
        let p: DeliveryProfile = serde_json::from_value(legacy).unwrap();
        p.validate().unwrap();

        let mut weak = base.clone();
        weak["params"]["pullG"] = serde_json::json!(1.0);
        let p: DeliveryProfile = serde_json::from_value(weak).unwrap();
        assert!(p.validate().unwrap_err().contains("pullG"));

        let mut steep = base;
        steep["params"]["pullUpAngle_deg"] = serde_json::json!(70);
        let p: DeliveryProfile = serde_json::from_value(steep).unwrap();
        assert!(p.validate().unwrap_err().contains("pullUpAngle_deg"));
    }

    /// The sight setting is what puts "SIGHT 100 mils" on a manual-dive card,
    /// and it was once lost between the file and the frontend: the struct
    /// expected `depressionMils`, the files and the TypeScript say
    /// `depression_mils`, and serde dropped the mismatch without a word.
    /// Loaded here the way both apps load the library. Since 0.4.0 the
    /// bundled profiles carry no sight number (the card works it from the
    /// jet's table), so the number here comes from a squadron's own file,
    /// which may still carry one.
    #[test]
    fn a_squadron_files_sight_setting_reaches_the_frontend() {
        let bundled = bundled_profiles().expect("the bundled library loads");
        assert!(
            bundled.iter().all(|p| p.sight.is_none()),
            "no bundled profile carries a fixed sight number: the figure comes from the jet's table"
        );
        let file = r#"[{
            "id": "a4ec.dive.man30", "aircraftId": "a4ec", "name": "30° Manual Dive (squadron)", "geometry": "dive",
            "deliveryMode": "MAN", "weaponClasses": ["bomb_ld"],
            "params": { "ingressAltitude_ft": 8000, "rollInAltitude_ft": 8000, "diveAngle_deg": 30, "releaseAltitude_ft": 4000, "releaseSpeed_ktas": 400, "pulloutG": 4 },
            "sight": { "depression_mils": 100, "notes": "the squadron's own figure" },
            "source": "squadron practice", "verified": false
        }]"#;
        let library = load_all(vec![UserFile { name: "squadron.json".into(), contents: Ok(file.into()) }]).expect("the library loads");
        assert!(library.warnings.is_empty(), "the squadron file loads cleanly: {:?}", library.warnings);
        let profile = library
            .profiles
            .iter()
            .find(|p| p.id == "a4ec.dive.man30")
            .expect("the squadron's a4ec.dive.man30 replaces the bundled one");

        let sight = profile.sight.as_ref().expect("the squadron's profile carries a sight setting");
        assert_eq!(sight.depression_mils, Some(100.0), "the squadron file says 100 mils");

        // What the frontend receives; src/lib/autoBuildAttack.ts reads sight.depression_mils.
        let sent = serde_json::to_value(profile).unwrap();
        assert_eq!(
            sent["sight"]["depression_mils"].as_f64(),
            Some(100.0),
            "the frontend reads sight.depression_mils, but was sent {}",
            sent["sight"]
        );
    }

    /// Every key path in `source` must come out of `sent` with the same value;
    /// `sent` may carry more (a null for each optional field a file leaves out).
    /// Numbers compare as f64, because serde_json keeps the integer 100 apart
    /// from the float 100.0 that an `Option<f64>` turns it into.
    fn collect_lost(path: &str, source: &Value, sent: &Value, lost: &mut Vec<String>) {
        match (source, sent) {
            (Value::Object(want), Value::Object(got)) => {
                for (key, want_value) in want {
                    let here = if path.is_empty() { key.clone() } else { format!("{path}.{key}") };
                    match got.get(key) {
                        Some(got_value) => collect_lost(&here, want_value, got_value, lost),
                        None => lost.push(format!("{here} is missing from what the frontend receives")),
                    }
                }
            }
            (Value::Array(want), Value::Array(got)) => {
                if want.len() != got.len() {
                    lost.push(format!("{path} had {} entries, now {}", want.len(), got.len()));
                    return;
                }
                for (i, (w, g)) in want.iter().zip(got).enumerate() {
                    collect_lost(&format!("{path}[{i}]"), w, g, lost);
                }
            }
            (Value::Number(want), Value::Number(got)) => {
                if want.as_f64() != got.as_f64() {
                    lost.push(format!("{path} was {want}, now {got}"));
                }
            }
            (want, got) => {
                if want != got {
                    lost.push(format!("{path} was {want}, now {got}"));
                }
            }
        }
    }

    /// No key in a bundled file may vanish on the way to the frontend. serde
    /// drops a key it does not recognise unless the struct says
    /// `deny_unknown_fields`, and a renamed field looks exactly like that. So
    /// each file's raw JSON is compared with what its profiles serialize back to.
    #[test]
    fn no_bundled_profile_loses_a_key_on_the_way_to_the_frontend() {
        let mut lost = Vec::new();
        let mut checked = 0;
        for (aircraft, json) in BUNDLED {
            let file: Value = serde_json::from_str(json).unwrap_or_else(|e| panic!("{aircraft}.json: {e}"));
            let entries = file.as_array().unwrap_or_else(|| panic!("{aircraft}.json is not an array of profiles"));
            for source in entries {
                let id = source["id"].as_str().unwrap_or("<no id>");
                let profile: DeliveryProfile =
                    serde_json::from_value(source.clone()).unwrap_or_else(|e| panic!("{id}: {e}"));
                let sent = serde_json::to_value(&profile).unwrap();

                let mut here = Vec::new();
                collect_lost("", source, &sent, &mut here);
                lost.extend(here.into_iter().map(|problem| format!("{id}: {problem}")));
                checked += 1;
            }
        }
        assert_eq!(checked, bundled_profiles().unwrap().len(), "every bundled profile is compared");
        assert!(lost.is_empty(), "keys lost between the bundled files and the frontend:\n{}", lost.join("\n"));
    }

    /// A squadron file may spell the key either way, and a misspelt one is an
    /// error rather than a value that quietly never arrives.
    #[test]
    fn a_sight_setting_takes_either_spelling_and_rejects_a_typo() {
        let snake: SightSetting = serde_json::from_str(r#"{ "depression_mils": 90 }"#).unwrap();
        assert_eq!(snake.depression_mils, Some(90.0), "depression_mils is what the bundled files use");

        let camel: SightSetting = serde_json::from_str(r#"{ "depressionMils": 90 }"#).unwrap();
        assert_eq!(camel.depression_mils, Some(90.0), "depressionMils must still load");

        let typo = serde_json::from_str::<SightSetting>(r#"{ "depresion_mils": 90 }"#);
        assert!(typo.is_err(), "a misspelt sight key must be an error, not silently dropped");
    }

    /// The 0-400 mil check in `validate` never ran while the sight value was
    /// being dropped on load. It has to fire on what a file says.
    #[test]
    fn an_implausible_sight_depression_in_a_file_is_rejected() {
        let (_, json) = BUNDLED.iter().find(|(aircraft, _)| *aircraft == "a4ec").unwrap();
        let mut file: Value = serde_json::from_str(json).unwrap();
        file[0]["sight"]["depression_mils"] = serde_json::json!(900);

        let Err(err) = parse_file("a4ec.json", &file.to_string()) else {
            panic!("a sight depression of 900 mils in a file was accepted");
        };
        assert!(err.contains("not a plausible depression"), "{err}");
    }

    #[test]
    fn a_gauge_release_speed_is_checked() {
        let base = bundled_profiles().unwrap().into_iter().find(|p| p.id == "f5e.dive.man30").unwrap();
        assert!(base.validate().is_ok());
        for bad in [0.0, -5.0, 900.0] {
            let mut p = base.clone();
            p.params["releaseSpeed_kias"] = serde_json::json!(bad);
            assert!(p.validate().is_err(), "{bad} kt on the gauge must be refused");
        }
    }
}
