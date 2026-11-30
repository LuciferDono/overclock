// Tool metadata for the timeline: icon and how a call renders.
import {
  Bell, Bot, Camera, Clipboard, ClipboardCopy, Compass, FilePenLine, FilePlus, FileSearch, FileText, FolderOpen,
  GitBranch, GitCommitHorizontal, GitCompare, Globe, Hand, History, Hourglass, List, ListChecks, Play, ScrollText,
  Search, Split, Square, SquareTerminal, Wrench, type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  get_context: Compass,
  list_dir: FolderOpen,
  read_file: FileText,
  write_file: FilePlus,
  edit_file: FilePenLine,
  find_files: FileSearch,
  search: Search,
  run_command: SquareTerminal,
  start_process: Play,
  process_output: ScrollText,
  stop_process: Square,
  list_processes: List,
  git_status: GitBranch,
  git_diff: GitCompare,
  git_log: GitCommitHorizontal,
  screenshot: Camera,
  clipboard_read: Clipboard,
  clipboard_write: ClipboardCopy,
  open_url: Globe,
  request_user_step: Hand,
  wait_for_step: Hourglass,
  notify: Bell,
  set_plan: ListChecks,
  update_plan: ListChecks,
  add_plan_steps: ListChecks,
  write_handoff: History,
  read_handoff: History,
  delegate_task: Split,
};
export const toolIcon = (tool: string): LucideIcon => ICONS[tool] ?? (/task|result|claim|progress/.test(tool) ? Bot : Wrench);

/** Calls that render as event cards in the timeline rather than plain rows. */
export type EventKind = 'plan' | 'notify' | 'step' | 'delegate' | 'handoff';
export function eventKind(tool: string): EventKind | null {
  if (tool === 'set_plan' || tool === 'update_plan' || tool === 'add_plan_steps') return 'plan';
  if (tool === 'notify') return 'notify';
  if (tool === 'request_user_step') return 'step';
  if (tool === 'delegate_task') return 'delegate';
  if (tool === 'write_handoff') return 'handoff';
  return null;
}

export const isPathTool = (tool: string) => /^(read_file|write_file|edit_file|list_dir|find_files|git_diff)$/.test(tool);
export const isCommandTool = (tool: string) => tool === 'run_command' || tool === 'start_process';
