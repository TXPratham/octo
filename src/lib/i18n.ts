import en from "@/i18n/en.json";
import hi from "@/i18n/hi.json";
import bn from "@/i18n/bn.json";
import ta from "@/i18n/ta.json";
import te from "@/i18n/te.json";
import mr from "@/i18n/mr.json";

export const UI_LANGUAGES = ["en", "hi", "bn", "ta", "te", "mr"] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];
export type Dictionary = typeof en;

const DICTS: Record<UiLanguage, Dictionary> = {
  en,
  hi,
  bn,
  ta,
  te,
  mr,
};

export const UI_LANGUAGE_LABELS: Record<UiLanguage, string> = {
  en: "English (EN)",
  hi: "हिंदी (HI)",
  bn: "বাংলা (BN)",
  ta: "தமிழ் (TA)",
  te: "తెలుగు (TE)",
  mr: "मराठी (MR)",
};

export function getDictionary(lang: UiLanguage): Dictionary {
  return DICTS[lang] ?? en;
}
