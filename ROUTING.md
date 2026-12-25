> Use Hub Allowances to enable or disable each account for Hub runs and automatic routing. Gemini Carbon and Claude Haiku remain excluded.

# AI Studio Hub — Routing Table

Which account and model each kind of work should use, what happens when an account runs low,
and the reserve rules. Source of truth for bots and for the Hub watchdog (`hub-watchdog.mjs`).
Thresholds live in `%LOCALAPPDATA%\AIStudioHub\watchdog-config.json`.

## Accounts

| Account | Instance ID | Plan | Use it for |
|---|---|---|---|
| **Mojtaba.mm** | `antigravity-803cef99-77bf-4686-b428-149233bd1050` | Google AI Pro | Default home for Gemini work. Heavy: `gemini-pro-orchestrator-neon`. Standard: `gemini-4-neon`. Light: `gemini-helium` / `gemini-3.8-flash`. |
| **Google Gemini (Antigravity)** (Mina) | `antigravity` | Google AI Pro (v1.4.3) | Always-on light watch work (`gemini-3.8-flash`), and second fallback. |
| **mojtaba** (free) | `antigravity-78fdf303-92f9-41a2-bc00-5fc57f32c39c` | Free tier | Last-resort fallback only. No always-on or heavy bots. |
| **Codex** | `codex` | ChatGPT Plus | **Reserved for GlenNeely.** Conserve weekly quota. Others may borrow it only as the second last resort (below). |
| **Claude** | `claude-4555334c-65b2-45bf-b8ac-49bb946b7364` | Claude subscription | Hub admin, thesis writing, khadang/Comet (Sonnet), Neely River engine. First last resort when Gemini is blocked (below). |

Never assign `Argon`, `Carbon`, `Haiku`, or retired `Hydrogen` (replaced by `Helium`) models.

## Bots: home account and model

| Bot | Work type | Home account / model | Tier |
|---|---|---|---|
| GlenNeely | NEoWave lead architect | Codex / `gpt-6.2-sol` | reserved |
| GlenTween | NEoWave validation | Mojtaba.mm / `gemini-pro-orchestrator-neon` | heavy |
| Neely River Engine Builder | Trading engine code | Claude / `claude-sonnet-5` | standard |
| AKTUATE Lead | Web app project lead | Mojtaba.mm / `gemini-4-neon` | heavy |
| AI Studio Hub Lead | Hub admin and code | Claude / `claude-opus-5-5` | heavy |
| Thesis & Research Assistant | Long-form academic writing | Claude / `claude-opus-5-5` | heavy |
| PhD & Defense Coordinator | Planning and coordination | Mojtaba.mm / `gemini-4-neon` | standard |
| khadang | Chief of Staff, routines, alerts | Claude / `claude-sonnet-5-5` | light |
| Comet | Email, calendar, messages | Claude / `claude-sonnet-5-5` | light |
| Conference & Career Scout | Scheduled web scouting | Mojtaba.mm / `gemini-3.8-flash` | light |
| Grader | Grading help | Mojtaba.mm / `gemini-3.8-flash` | light |
| Parlez | French practice | Mina / `gemini-3.8-flash` | light |
| AI News Scout | Daily news scan | Codex / `gpt-6-luna` | standard (consider moving off Codex to protect GlenNeely's quota) |

## Automatic quota moves (watchdog, every 5 minutes)

- **Move:** when a bot's account/model has **≤ 8%** left (the lower of its 5-hour and weekly windows).
  Exception: if only the 5-hour window is low and it resets within 45 minutes, the bot waits.
- **Tier** comes from the model name (`modelTiers` in the router policy): Opus, Neon, Orchestrator, gpt-6.2 = heavy; Flash = light; everything else = standard.
- **Target:** the first account in the bot's tier chain that has **≥ 25%** left:

| Tier | 1st choice | 2nd | 3rd |
|---|---|---|---|
| heavy | Mojtaba.mm `gemini-pro-orchestrator-neon` | Mina `gemini-4-neon` | mojtaba `gemini-3.8-flash` |
| standard | Mojtaba.mm `gemini-4-neon` | Mina `gemini-4-neon` | mojtaba `gemini-helium` |
| light | Mojtaba.mm `gemini-3.8-flash` | Mina `gemini-3.8-flash` | mojtaba `gemini-3.8-flash` |

- **Last resort (approved by Moji):** used only while Gemini is blocked (`GEMINI_BLOCKED` exists) and no account above can be used.

| Order | Account | Only while it has | heavy | standard | light |
|---|---|---|---|---|---|
| 1 | Claude | ≥ 25% left | `claude-opus-5-5`, else `claude-sonnet-5-5` | `claude-sonnet-5-5`, else `claude-sonnet-5` | same as standard |
| 2 | Codex | **≥ 50%** left | `gpt-6.2-sol` | `gpt-6-luna` | `gpt-6-luna` |

  The model must be one the account really offers. Pay-per-use API accounts and accounts turned off in Hub Allowances are
  never used. A bot leaves Codex as soon as Codex drops under 50%. Change or switch it off with `lastResort` in the
  settings file (`[]` = off).
- **Still low after a move:** if the account a bot was moved to runs out as well, the bot moves on again and still remembers its home.
- **Restore:** the bot moves back to its home account once that account has **≥ 40%** left and at least 30 minutes have passed.
  A bot whose home is a blocked Google account waits until Gemini is allowed again.
- **Manual wins:** if Moji changes a moved bot's model by hand, the watchdog cancels its pending restore.
- **Reserve:** GlenNeely stays on Codex unless Codex itself drops to ≤ 2%.
- Every move and restore appears in the dashboard (`/dashboard`) and in khadang's alerts.

## How each message picks a model (auto-router)

Before a message reaches a bot, `hub-router.mjs` decides whether it is light, standard or heavy work, then picks the account.

- **Heavy:** debugging, refactoring, building or designing a system, proofs, deep research, writing thesis chapters.
- **Standard:** writing, analysis, errands (booking, forms), and anything whose difficulty is unclear.
- **Light:** quick lookups, reminders, short questions about mail, calendar, bots or quota, small talk.
- **Follow-ups** ("go", "next", "ادامه بده") keep the chat's model, or a stronger one if the work before them was heavy.
  "Still not working" moves up to a strong model.
- Misspellings and Persian are understood. `#light`, `#standard` or `#heavy` in a message always wins.
- The dearest families (Fable, Astra) count as heavy and are only used when nothing cheaper fits.
- A bot set to **Fixed** on the dashboard is never re-routed.
- Tests: `node --test "test/*.test.mjs"` in the Hub folder. Add a message that was routed badly to `test/router-messages.mjs`.

## Coordination rules (apply to every bot)

- Bot-to-bot reviews stop after **2 rounds**. Then a short decision summary goes to Moji.
- Bots do not undo automatic quota moves.
- Bots finish what they start: they do every step they can, end with "Next:" or "Need you:" when work is left, and come back
  on their own with `check_back`. The Hub adds this rule once to "Rules for every bot" (Settings → You and your bots → About you).
  Edit or delete it there; the Hub will not put it back. The text is in `hub-bot-rules.mjs`.
- Moji gets alerts for: bots waiting on him for more than 30 minutes, tasks stuck for 2+ hours,
  failed tasks or routines, and accounts that are running out.
