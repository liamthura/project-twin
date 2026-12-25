/**
 * Shared helpers for MCP Portability & Preview surfaces (decomposed from DataPanel).
 */

export function downloadTextBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

export const FIELD_LABELS = {
  "profile.bio": "About",
  "profile.current_role": "Role",
  "profile.location": "Based in",
  "profile.organisation": "Organisation",
  "profile.preferred_name": "Preferred name",
  "profile.name": "Name",
  "profile.languages_spoken": "Languages",
  "profile.work_experience": "Work experience",
  "profile.education": "Education",
  "preferences.communication.default.tone": "Communication tone",
  "preferences.communication.default.detail_level": "Communication detail level",
  "preferences.communication.default.locale": "Communication locale",
  "preferences.communication.mood_overrides": "Mood overrides",
  "preferences.response_format": "Response format",
  "preferences.code_style.preferred_languages": "Preferred languages",
  "preferences.code_style.frameworks": "Frameworks",
  "preferences.code_style.tools": "Tools",
  "preferences.likes_dislikes": "Likes & dislikes",
  "preferences.learning_style.preferred": "Preferred learning methods",
  "preferences.learning_style.avoid": "Learning methods to avoid",
  "projects.top_of_mind": "Top of mind",
  "projects.projects": "Projects",
  "goals.goals": "Goals",
  "knowledge.domains": "Skills & domains",
  "knowledge.mental_tabs": "Mental tabs",
  "lifestyle.hobbies": "Hobbies & activities",
  "lifestyle.interests": "Interests",
  "lifestyle.personality_traits": "Personality traits",
  "lifestyle.values": "Values",
  "lifestyle.wellness": "Wellness",
  "learning_log.entries": "Learning log",
  "inventory.items": "Inventory",
  "media.items": "Media",
  "aesthetics.styles": "Aesthetics",
};

export function labelForField(field) {
  return FIELD_LABELS[field] || field || "your persona";
}
