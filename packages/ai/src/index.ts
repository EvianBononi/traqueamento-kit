export { AiError, AI_ERROR_MESSAGES, type AiErrorCode } from './errors';
export {
  fetchPage,
  validatePublicUrl,
  isBlockedIPv4,
  FETCH_MAX_BYTES,
  FETCH_MAX_REDIRECTS,
  FETCH_TIMEOUT_MS,
  type FetchPageDeps,
  type FetchedPage,
} from './fetch-page';
export { extractPage, readPage, slimHtml, EXTRACT_MAX_CHARS, SLIM_MAX_INPUT, TRUNCATED_WARNING } from './extract';
export {
  parseGtmExport,
  adsName,
  conversionHintSchema,
  type ConversionHint,
  parsePublicGtm,
  fetchPublicGtm,
  gtmIdsFromSummary,
  gtmSummarySchema,
  GTM_ID_RE,
  type GtmSummary,
  type GtmTag,
  type GtmPlatforms,
  type TriggerDesc,
  type GtmCondition,
  type FetchGtmDeps,
} from './gtm';
export { pageSummarySchema, type PageSummary, type IframeKind } from './summary';
export {
  validateSuggestions,
  platformsFound,
  suggestInputSchema,
  platformSchema,
  MAX_SUGGESTIONS,
  TYP_VIEW,
  WHATSAPP_CONTACT,
  type Platform,
  type SuggestInput,
  type SuggestResult,
  type Suggestion,
  type SuggestedEvent,
  type SuggestedTrigger,
} from './rules';
export { suggestEvents, AI_MODEL, SYSTEM_PROMPT, OUTPUT_JSON_SCHEMA, buildUserMessage, type SuggestDeps } from './suggest';
