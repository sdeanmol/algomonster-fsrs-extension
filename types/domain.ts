/**
 * @file Central Domain Models and Data Schemas
 * @module types/domain
 * @context Shared across all extension environments (Background Service Worker, Content Scripts, Popup UI, Dashboard, Options)
 * @description Defines the core data entities, spaced repetition (FSRS) states, highlight marks, Pomodoro timer
 * states, user configuration, cross-context messaging schemas, and the overarching `chrome.storage.local` structure.
 */

import { Rating, State } from 'ts-fsrs';
import type { CardType } from '../features/tracker/utils/clozeParser';
import type { ImageOcclusionData } from '../features/tracker/utils/imageOcclusion';

/**
 * Re-exported core FSRS review rating enum directly from ts-fsrs.
 * - `Again` (1): Complete blackout / incorrect recall.
 * - `Hard` (2): Correct response recalled with serious difficulty.
 * - `Good` (3): Correct response recalled after a hesitation.
 * - `Easy` (4): Perfect recall with zero hesitation.
 */
export { Rating };

/**
 * Re-exported core FSRS card learning state enum directly from ts-fsrs.
 * - `New` (0): Card has never been studied.
 * - `Learning` (1): Card is currently in the initial learning phase.
 * - `Review` (2): Card graduated into the regular spaced review cycle.
 * - `Relearning` (3): Card lapsed and is being relearned.
 */
export { State };

/**
 * FSRS algorithm parameters controlling memory stability, difficulty decay, and retention targets.
 */
export interface FSRSParameters {
    /** 17 or 19 model weights for the Free Spaced Repetition Scheduler algorithm */
    w: number[];
    /** Power forgetting curve decay exponent (standard value typically -0.5) */
    decay: number;
    /** Scale factor determining interval lengths based on target retention */
    factor: number;
    /** Desired probability of successful recall at review time (e.g. 0.9 for 90%) */
    requestRetention: number;
    /** Version identifier of the parameter configuration schema (e.g., "v4", "v5") */
    version?: string;
    /** Unix timestamp (milliseconds) when these parameters were calculated or updated */
    timestamp?: number;
}

/**
 * Pre-reveal metacognitive confidence score (1=Low/Guessing, 2=Medium, 3=High/Certain).
 */
export type ConfidenceScore = 1 | 2 | 3;

/**
 * Structured diagnostic categories for failed/struggled recall attempts.
 */
export type LapseReasonCategory =
    | 'wrong_pattern'
    | 'edge_case'
    | 'implementation'
    | 'complexity'
    | 'forgot_invariant'
    | 'time_pressure';

/**
 * Historical review log entry recording a single spaced repetition study event for a card.
 */
export interface ReviewLog {
    /** The user's assessment rating (Again=1, Hard=2, Good=3, Easy=4) */
    rating: Rating | number;
    /** Unix timestamp (milliseconds) representing the exact time of the review */
    date: number;
    /** Time taken by the user to review and answer this problem (in milliseconds or seconds) */
    duration?: number;
    /** Card's learning state (`New`, `Learning`, `Review`, `Relearning`) at the time of review */
    state?: State;
    /** Diagnostic failure mode recorded when rating Again or Hard */
    lapseReason?: LapseReasonCategory | string;
    /** Optional short diagnostic note explaining what went wrong on a lapse */
    lapseNote?: string;
    /** Pre-reveal metacognitive confidence rating (1=Low/Guessing, 2=Medium, 3=High/Certain) */
    preConfidence?: ConfidenceScore;
    /** Additional metadata or custom fields stored alongside the review */
    [key: string]: unknown;
}

/**
 * Pure mathematical FSRS memory metrics for a card, serialized as numeric timestamps for JSON persistence.
 */
export interface FSRSCardState {
    /** Unix timestamp (milliseconds) indicating when the card is next due for review */
    due: number;
    /** Memory stability in days (time required for retrievability to drop from 100% to requestRetention) */
    stability: number;
    /** Card difficulty rating on a continuous scale from 1 (easiest) to 10 (hardest) */
    difficulty: number;
    /** Number of days elapsed since the card's previous review */
    elapsed_days: number;
    /** Number of days scheduled between the previous review and this due date */
    scheduled_days: number;
    /** Current step index in short-term learning/relearning sequence */
    learning_steps: number;
    /** Total number of successful review repetitions completed */
    reps: number;
    /** Total number of times recall failed after the card was in Review state (lapses) */
    lapses: number;
    /** Current memory lifecycle state: New(0), Learning(1), Review(2), Relearning(3) */
    state: State;
    /** Unix timestamp (milliseconds) of the most recent review, or null if unreviewed */
    last_review?: number | null;
}

/**
 * Application Spaced Repetition Card entity stored in `chrome.storage.local`.
 * Represents a tracked LeetCode/AlgoMonster problem and its notes, complexity, and FSRS parameters.
 */
export interface Card extends FSRSCardState {
    /** Unique problem identifier (e.g., URL slug or algorithmic problem title hash) */
    id: string;
    /** Human-readable title of the problem (e.g., "Two Sum") */
    problemTitle: string;
    /** Canonical URL to the problem page on LeetCode or AlgoMonster */
    problemUrl: string;
    /** Markdown notes, problem summary, or key learnings recorded by the user */
    textRead?: string;
    /** Algorithmic approach explanation (e.g., "Hash map with complement lookups") */
    approach?: string;
    /** Big-O time complexity annotation (e.g., "O(n)") */
    timeComplexity?: string;
    /** Big-O space complexity annotation (e.g., "O(n)") */
    spaceComplexity?: string;
    /** Categorical tags associated with this card (e.g., ["Array", "Hash Table"]) */
    tags?: string[];
    /** Chronological history of all review sessions performed on this card */
    historyLog?: ReviewLog[];
    /** Due timestamp prior to the latest review, used for review undo operations */
    previousDue?: number;
    /** Most recent user rating submitted for this card */
    lastRating?: number;
    /** Problem signal or constraint that triggers pattern recognition */
    triggerCue?: string;
    /** Core algorithmic pattern or invariant mental model */
    mentalModel?: string;
    /** Linked confusable counterpart card IDs for discrimination practice */
    confusableCardIds?: string[];
    /** Concise plain-English summary of the core insight without code syntax */
    plainSummary?: string;
    /** Card format discriminator (basic, cloze) */
    cardType?: CardType;
    /** 1-based active cloze deletion index for cloze cards */
    clozeIndex?: number;
    /** Card-embedded diagram with normalized `[x%, y%, w%, h%]` occlusion masks */
    imageOcclusions?: ImageOcclusionData;
    /** Extensible metadata key-value store */
    [key: string]: unknown;
}

/**
 * DOM Node metadata representation for precise text range restoration across page reloads.
 */
export interface DOMMeta {
    /** XPath or CSS structural hierarchy path identifying the boundary DOM container */
    path?: string;
    /** Character offset within the container text node */
    offset?: number;
    /** Contextual prefix/suffix text snippet around the selection to verify anchor validity */
    textSnippet?: string;
    /** Additional anchor parameters */
    [key: string]: unknown;
}

/**
 * Web page text highlight mark entity stored in `chrome.storage.local`.
 */
export interface HighlightMark {
    /** Unique identifier for the highlight mark (UUID or timestamp) */
    id: string;
    /** Target webpage URL where the text was highlighted */
    url: string;
    /** The extracted string of highlighted text */
    text: string;
    /** Background hex color code used for rendering the highlight overlay */
    color: string;
    /** Semantic classification or highlight style type */
    type?: string;
    /** Unix timestamp (milliseconds) when the highlight was created */
    createdAt: number;
    /** User-annotated personal note or insight attached to this highlight */
    note?: string;
    /** User-defined category or folder tag (e.g., "Dynamic Programming") */
    category?: string;
    /** DOM boundary positioning metadata for restoring selections upon navigation */
    highlightSource?: {
        /** Start boundary anchor point */
        startMeta?: DOMMeta;
        /** End boundary anchor point */
        endMeta?: DOMMeta;
    };
    /** Extensible properties */
    [key: string]: unknown;
}

/**
 * Saved bookmark item linking to an algorithmic problem or documentation page.
 */
export interface BookmarkItem {
    /** Target destination URL */
    url: string;
    /** Page or problem title */
    title: string;
    /** Unix timestamp (milliseconds) when the bookmark was recorded */
    createdAt?: number;
    /** Additional bookmark attributes */
    [key: string]: unknown;
}

/**
 * Runtime messaging action types used for cross-context dispatching between
 * Background, Content Scripts, Popup, and Dashboard pages.
 */
export enum MessageType {
    /** Persist or update a card entity in central storage */
    SYNC_CARD = 'SYNC_CARD',
    /** Query card data by problem URL or ID */
    GET_CARD = 'GET_CARD',
    /** Delete a card entity from storage */
    DELETE_CARD = 'DELETE_CARD',
    /** Trigger or synchronize Pomodoro timer lifecycle actions */
    POMODORO_ACTION = 'POMODORO_ACTION',
    /** Dispatch a desktop notification for testing settings */
    TEST_NOTIFICATION = 'TEST_NOTIFICATION',
    /** Toggle the automated weekly summary generation flag */
    TOGGLE_WEEKLY_SUMMARY = 'TOGGLE_WEEKLY_SUMMARY',
    /** Snooze problem review notifications for a specified duration */
    SNOOZE_NOTIFICATION = 'SNOOZE_NOTIFICATION',
    /** Persist problem approach notes without mutating FSRS metrics */
    SAVE_APPROACH = 'SAVE_APPROACH',
    /** Broadcast a command to refresh active content script UI states */
    REFRESH_STATE = 'REFRESH_STATE',
    /** Toggle or update the active-recall occlusion box overlay */
    TOGGLE_OCCLUSION_BOX = 'TOGGLE_OCCLUSION_BOX'
}

/**
 * Standard envelope structure for cross-context Chrome runtime messages.
 */
export interface ExtensionMessage {
    /** Identified action type from the `MessageType` enum */
    type?: MessageType | string;
    /** Alternative action identifier field used interchangeably with `type` */
    action?: MessageType | string;
    /** Arbitrary data payload passed along with the message request */
    payload?: unknown;
    /** Snooze duration parameter in minutes (used with `SNOOZE_NOTIFICATION`) */
    minutes?: number;
    /** Boolean toggle flag (used with `TOGGLE_WEEKLY_SUMMARY`) */
    enabled?: boolean;
    /** Additional message properties */
    [key: string]: unknown;
}

/**
 * Standard structured response contract returned by runtime message listeners.
 * @template T - The type of data contained in the response payload.
 */
export interface MessageResponse<T = unknown> {
    /** True if the requested operation completed without error, otherwise false */
    success: boolean;
    /** Result data payload returned on success */
    data?: T;
    /** Human-readable error message explaining failure */
    error?: string;
    /** Additional response metadata */
    [key: string]: unknown;
}

/**
 * User configuration preferences for browser desktop notifications and badge icons.
 */
export interface NotificationSettings {
    /** Master switch for desktop notifications */
    enabled?: boolean;
    /** Notification schedule frequency (e.g. "daily", "hourly") */
    frequency?: string;
    /** Notification importance priority level */
    priority?: string;
    /** Whether desktop notifications remain visible until dismissed by the user */
    requireInteraction?: boolean;
    /** Whether notifications are suppressed during specified quiet hours */
    quietHoursEnabled?: boolean;
    /** Start time for quiet hours in "HH:MM" 24-hour format */
    quietHoursStart?: string;
    /** End time for quiet hours in "HH:MM" 24-hour format */
    quietHoursEnd?: string;
    /** Whether to display due card counts on the extension action badge */
    badgeEnabled?: boolean;
    /** Secondary flag controlling due badge rendering */
    showDueBadge?: boolean;
}

/**
 * Whitelist record specifying websites where the extension content script should activate.
 */
export interface WhitelistedWebsite {
    /** Fully qualified domain name or hostname pattern (e.g. "leetcode.com") */
    domain: string;
    /** True if this domain is bundled as part of the factory default whitelist */
    isDefault?: boolean;
    /** Display label for the website in the options list */
    name?: string;
}

/**
 * Named color palette definition for text highlighting.
 */
export interface Palette {
    /** Display name of the color palette */
    name: string;
    /** Array of hex color code strings belonging to this palette */
    colors: string[];
}

/**
 * Visual styling, popup display, and highlighter appearance settings.
 */
export interface ExtensionSettings {
    /** Index of the currently selected palette in `palettes` */
    activePaletteIndex?: number;
    /** Default hex color applied when creating a new highlight */
    defaultHighlightColor?: string;
    /** Default icon/symbol character used for annotations */
    defaultSymbolChar?: string;
    /** Default color applied to annotation symbols */
    defaultSymbolColor?: string;
    /** Flag enabling verbose debug logs and developer tooling */
    developerMode?: boolean;
    /** Available highlighter color palettes */
    palettes?: Palette[];
    /** Recently selected hex color strings for fast access */
    recentColors?: string[];
    /** Whether to render visual memory analytics charts in the popup/dashboard */
    showCharts?: boolean;
    /** Whether to render daily goal focus and streak momentum in the popup */
    showDailyFocus?: boolean;
    /** Whether to display the inline toolbar when text is selected */
    showMarkerPopup?: boolean;
    /** Whether to display the floating launcher button on target problem pages */
    showLauncher?: boolean;
    /** Whether to require a recall generation attempt before revealing the approach */
    requireGenerationBeforeReveal?: boolean;
    /** Whether to interleave due cards across topics during review sessions */
    interleaveReviewQueue?: boolean;
    /** Whether to hide topic tags until the approach is revealed (Blind Mode) */
    hideTagsDuringReview?: boolean;
    /** Local hour of day (0-23, default 4) when a new study day begins */
    dayRolloverHour?: number;
    /** Maximum new cards (`State.New`) allowed per study day (`null` = unlimited) */
    dailyNewLimit?: number | null;
    /** Maximum review/relearning cards allowed per study day (`null` = unlimited) */
    dailyReviewLimit?: number | null;
    /** Whether to defer sibling cards from the same problem until the next study day */
    burySiblings?: boolean;
}

/**
 * Configuration and geometry state for the active-recall 2D occlusion box overlay.
 */
export interface OcclusionBoxSettings {
    /** Whether the occlusion box overlay is currently active/visible */
    enabled: boolean;
    /** Fill color hex string (e.g. "#1e1e2e") */
    color: string;
    /** Fill opacity in [0.1, 1] (from translucent peek to solid cover) */
    opacity: number;
    /** Viewport-relative left coordinate in pixels */
    x: number;
    /** Viewport-relative top coordinate in pixels */
    y: number;
    /** Box width in pixels */
    width: number;
    /** Box height in pixels */
    height: number;
}

/**
 * Aggregated user preferences combining theme, notifications, FSRS tuning, and whitelists.
 */
export interface UserSettings {
    /** Selected UI color theme (e.g., "dark", "light", "system") */
    theme?: string;
    /** Desktop notification preferences */
    notificationSettings?: NotificationSettings;
    /** Visual and highlighter styling options */
    extensionSettings?: ExtensionSettings;
    /** Global customized FSRS model weights and retention configuration */
    fsrsGlobalParams?: FSRSParameters | Partial<FSRSParameters> | Record<string, unknown>;
    /** List of authorized web domains for content script execution */
    whitelistedWebsites?: WhitelistedWebsite[];
    /** Daily review goal target count, or null if disabled */
    dailyGoalTarget?: number | null;
    /** Longest consecutive daily study streak achieved */
    longestStreak?: number;
    /** Array of achievement IDs successfully unlocked by the user */
    unlockedAchievements?: string[];
    /** State tracking for review rating prompt snoozing and visibility */
    ratingPromptState?: { snoozedUntil?: number; status?: string };
    /** Additional extensible settings keys */
    [key: string]: unknown;
}

/**
 * Exported JSON / NDJSON backup archive schema containing user study data and settings.
 */
export interface BackupData {
    /** Format type discriminator (e.g., "algomonster-fsrs-backup") */
    type?: string;
    /** Core payload or array of entity records */
    data?: unknown;
    /** Backup format schema version number */
    version?: string | number;
    /** Unix timestamp (milliseconds) when the backup archive was produced */
    timestamp?: number;
    /** Record counts summary map by entity type */
    counts?: { [key: string]: number };
    /** SHA-256 or MD5 integrity checksum of the serialized records */
    checksum?: string;
    /** Additional metadata fields */
    [key: string]: unknown;
}

/**
 * Active Pomodoro timer runtime state synchronized across windows and workers.
 */
export interface PomodoroState {
    /** Current operating state of the timer */
    state: 'idle' | 'running' | 'paused';
    /** Current session phase */
    phase: 'focus' | 'shortBreak' | 'longBreak';
    /** Unix timestamp (milliseconds) when the current countdown period completes */
    targetEndTime: number;
    /** Ordinal index of the current work session in the current cycle */
    currentSession: number;
}

/**
 * Configurable duration thresholds for Pomodoro cycles.
 */
export interface PomodoroSettings {
    /** Work focus duration in minutes */
    focusDuration: number;
    /** Short rest duration in minutes */
    shortBreakDuration: number;
    /** Extended rest duration in minutes after completing multiple focus cycles */
    longBreakDuration: number;
    /** Number of focus sessions required before triggering a long break */
    sessionsBeforeLongBreak: number;
}

/**
 * Cumulative Pomodoro productivity metrics tracked per calendar date.
 */
export interface PomodoroStats {
    /** Number of focus sessions completed today */
    sessionsToday: number;
    /** Cumulative focus minutes logged today */
    focusMinutesToday: number;
    /** ISO date string ("YYYY-MM-DD") representing the date of recorded stats */
    lastDate: string;
}

/**
 * Canonical tag registry entry stored in `chrome.storage.local` under `tagRegistry`.
 */
export interface TagEntry {
    /** Stable UUID identifier (never changes after creation) */
    id: string;
    /** Mutable human-readable display name */
    name: string;
}

/**
 * Post-Pomodoro structured reflection journal entry combining retrieval and elaboration.
 */
export interface ReflectionEntry {
    /** Unique identifier for this reflection entry */
    id: string;
    /** Unix timestamp (milliseconds) when the reflection was recorded */
    timestamp: number;
    /** Duration of the completed focus session in minutes */
    focusDurationMinutes: number;
    /** What pattern or concept clicked during the session */
    whatClicked: string;
    /** What tripped the learner up or what to try next */
    whatToImprove: string;
    /** Extensible reflection properties */
    [key: string]: unknown;
}

/**
 * Curriculum mastery goal and prerequisite ordering for a single topic tag.
 */
export interface TopicGoal {
    /** Tag UUID (from `tagRegistry`) or tag name */
    tagId: string;
    /** Target FSRS retention rate (e.g., 0.85 or 85) */
    targetRetention: number;
    /** Curriculum ordering index */
    order: number;
    /** Tag IDs of prerequisite topics that should be mastered first */
    prerequisiteTagIds: string[];
}

/**
 * Shape of an uncommitted approach draft stored for a problem URL without an existing card.
 */
export interface DraftEntry {
    /** Markdown text describing the algorithmic approach or solution notes. */
    approach?: string;
    /** Big-O time complexity notation (e.g., 'O(N log N)'). */
    timeComplexity?: string;
    /** Big-O space complexity notation (e.g., 'O(1)'). */
    spaceComplexity?: string;
    /** Problem signal or constraint that triggers pattern recognition. */
    triggerCue?: string;
    /** Core algorithmic pattern or invariant mental model. */
    mentalModel?: string;
    /** Concise plain-English summary of the core insight without code syntax. */
    plainSummary?: string;
    /** Linked confusable counterpart card IDs. */
    confusableCardIds?: string[];
    /** Categorical tags */
    tags?: string[];
    /** Last-modified epoch timestamp in milliseconds */
    updatedAt?: number;
    /** Catch-all for forward compatibility with future metadata. */
    [key: string]: unknown;
}

/**
 * Current storage schema version for `chrome.storage.local` data migrations.
 */
export const CURRENT_STORAGE_SCHEMA_VERSION = 1;

/**
 * Root schema definition for all entities persisted in `chrome.storage.local`.
 */
export interface StorageData {
    /** Monotonically increasing storage schema version for idempotent update migrations */
    schemaVersion?: number;
    /** Collection of all tracked spaced repetition cards */
    fsrsCards?: Card[];
    /** Uncommitted approach drafts keyed by normalized URL (or url::__new__) */
    approachDrafts?: Record<string, DraftEntry | string>;
    /** Canonical tag registry mapping stable UUIDs to mutable display names */
    tagRegistry?: TagEntry[];
    /** Daily review count map indexed by ISO date string ("YYYY-MM-DD" -> count) */
    fsrsActivity?: { [date: string]: number };
    /** Topic-specific custom FSRS weight arrays indexed by category name */
    fsrsTopicWeights?: { [topic: string]: number[] };
    /** Global FSRS scheduler algorithm parameters */
    fsrsGlobalParams?: FSRSParameters | Partial<FSRSParameters> | Record<string, unknown>;
    /** Desktop notification configuration */
    notificationSettings?: NotificationSettings;
    /** Array of user-whitelisted domains where content scripts run */
    whitelistedWebsites?: WhitelistedWebsite[];
    /** Visual, toolbar, and palette customization settings */
    extensionSettings?: ExtensionSettings;
    /** Active UI theme name */
    theme?: string;
    /** Persistent text highlight marks across websites */
    marks?: HighlightMark[];
    /** Saved problem and documentation bookmarks */
    bookmarks?: BookmarkItem[];
    /** Live synchronized state of the Pomodoro timer */
    pomodoroState?: PomodoroState;
    /** User-defined Pomodoro interval lengths */
    pomodoroSettings?: PomodoroSettings;
    /** Daily Pomodoro session and time totals */
    pomodoroStats?: PomodoroStats;
    /** Flag indicating whether the weekly study digest summary is enabled */
    weeklySummaryEnabled?: boolean;
    /** Target number of cards to review daily */
    dailyGoalTarget?: number | null;
    /** All-time longest consecutive study day streak */
    longestStreak?: number;
    /** Array of achievement IDs successfully unlocked by the user */
    unlockedAchievements?: string[];
    /** Consolidated user settings wrapper */
    userSettings?: UserSettings;
    /** Post-Pomodoro reflection journal entries */
    reflectionLogs?: ReflectionEntry[];
    /** Curriculum topic mastery goals and prerequisite ordering */
    topicGoals?: TopicGoal[];
    /** Active-recall 2D occlusion box configuration and geometry */
    occlusionSettings?: OcclusionBoxSettings;
    /** Extensible storage properties */
    [key: string]: unknown;
}

/**
 * Representation of a single milestone achievement in the lightweight gamification system.
 */
export interface Achievement {
    /** Unique identifier for the achievement (e.g., "first_review", "streak_7") */
    id: string;
    /** Display title of the achievement */
    title: string;
    /** Explanatory description and criteria required to unlock */
    description: string;
    /** Visual emoji or icon representation */
    icon: string;
    /** Whether the user has unlocked this achievement */
    unlocked: boolean;
    /** Formatted human-readable progress string towards unlocking (e.g., "4 / 7 days") */
    progress?: string;
    /** Numeric progress percentage between 0 and 100 */
    progressPercent?: number;
}

/**
 * Summary of all-time study statistics and personal bests.
 */
export interface PersonalRecords {
    /** Current active consecutive study day streak */
    currentStreak: number;
    /** All-time highest consecutive study day streak */
    longestStreak: number;
    /** Highest number of card reviews completed on any single calendar day */
    maxDailyReviews: number;
    /** Total lifetime card reviews completed across all days */
    totalReviews: number;
    /** Total cards currently tracked in the collection */
    totalCards: number;
}
