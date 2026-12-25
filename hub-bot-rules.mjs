// hub-bot-rules.mjs — one short rule the Hub offers to every bot: finish what you start.
//
// It goes at the end of "Rules for every bot" (in the app: Settings → You and your bots → About you), which every bot,
// old or new, reads on each turn. The text already there is never changed. The rule is added once: if Moji
// edits or deletes it, it stays that way. A bot's own standing instructions win over it.
import fs from 'node:fs';
import path from 'node:path';

export const FINISH_RULE = 'HUB-FINISH: Finish what you start for Moji. Do every step you can before you reply, not only the first one. ' +
  'Stop for their OK before anything that sends, submits, pays, publishes or deletes, such as the final Submit of a job application, unless they already told you to do exactly that. ' +
  'If you stop with work left, end with one line: "Next:" and the next step. If that step is yours but has to wait (for a reply, a download, a limit), ' +
  'set check_back now so you return on your own, and say when; never promise to come back without it, and if check_back is refused, say who has to pick it up. ' +
  'If you cannot go on without Moji, first do everything that does not depend on it, then end with one line: "Need you:" and the exact thing to decide, send or tap. ' +
  'When Moji writes "go", "next" or "continue", take the next unfinished step in this chat; do not ask which one. ' +
  'For work that runs over days, keep one line in your memory on where it stands, and remove it when it is done.';

const MAX_RULES = 24000; // the app refuses longer rules
const markFile = (dataDir) => path.join(dataDir, 'finish-rule-added');

/** The rules with the finish rule at the end, or unchanged when it was added before or does not fit. */
export function withFinishRule(rules, dataDir) {
  const text = String(rules || '');
  if (text.includes('HUB-FINISH') || fs.existsSync(markFile(dataDir))) return text;
  const next = text.trim() ? `${text.trimEnd()}\n\n${FINISH_RULE}` : FINISH_RULE;
  return next.length <= MAX_RULES ? next : text;
}

/** Call once the rules are saved, so a rule Moji deletes later does not come back. */
export function rememberFinishRule(rules, dataDir) {
  if (!String(rules || '').includes('HUB-FINISH') || fs.existsSync(markFile(dataDir))) return;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(markFile(dataDir), new Date().toISOString(), 'utf8');
}
