export type JarvisStatus =
  | "offline"
  | "connecting"
  | "standby"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export type MicMode = "continuous" | "voice_activation" | "push_to_talk";

export interface VoiceOption {
  id: string;
  display_name?: string;
  gender?: string;
  language_code?: string;
  description?: string;
}

export interface JarvisSettings {
  operatorName: string;
  voiceName: string;
  micMode: MicMode;
  vadSensitivity: number; // 0.008 to 0.08 RMS threshold
  wakeWordEnabled: boolean;
  deepReasoning: boolean;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ConversationMessage {
  id: string;
  role: "operator" | "jarvis" | "system" | "command";
  text: string;
  timestamp: string;
  sources?: GroundingSource[];
  actionUrl?: string;
  actionLabel?: string;
  isStreaming?: boolean;
}

export interface CommandLogItem {
  id: string;
  name: string;
  summary: string;
  status: "pending_approval" | "executed" | "denied" | "failed";
  timestamp: string;
  url?: string;
}

export interface FormFieldProposal {
  label: string;
  selector?: string;
  value: string;
}

export interface FormApprovalRequest {
  id: string;
  formTitle: string;
  fields: FormFieldProposal[];
  resolve: (approved: boolean) => void;
}

export interface BrowserPageData {
  title: string;
  url: string;
  textContent: string;
  links: Array<{ text: string; href: string }>;
}

export interface SearchResultData {
  query: string;
  summary: string;
  sources: GroundingSource[];
  searchUrl: string;
}
