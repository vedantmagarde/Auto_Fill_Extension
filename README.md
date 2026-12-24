# Personal Job AutoFill (local only)

A private Chrome/Edge Manifest V3 extension that fills job application forms (Greenhouse, Lever, Ashby, Workday, Google Forms, Microsoft Forms) from your local profiles, **auto-attaches your resume PDF**, **learns answers from what you type**, and **syncs to a gitignored local JSON file** so your data never gets lost.

- No server, no account, no tracking.
- Never clicks Submit. You always review first.

## Install
1. Clone or extract this repository locally (so `manifest.json` is at the root of the folder).
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select this folder.
5. The Options page opens automatically—fill in your profile, upload your Resume PDF, and optionally link a local `.json` backup file.
6. Pin the extension from the toolbar puzzle icon.

## Keeping Your Data Safe in a Local File (`.gitignore`d)
Browser storage (`chrome.storage.local`) persists across restarts, **but** uninstalling the extension or clearing browser site data deletes it.
To keep a real file copy on disk:
1. Open **Options → Local File Persistence** and click **Create / Link local .json file**.
2. Save it inside this repo as `personal-data.local.json` (already excluded by `.gitignore` so it will never be committed to GitHub).
3. Whenever you update your profile or learned answers, the extension writes directly to that file (or prompts 1-click **Sync now** if Chrome needs permission after a browser restart).
4. If browser storage is ever wiped, click **Load & Link existing .json file** to restore everything instantly.

## Shortcuts & Workflow
| Shortcut | Action |
|---|---|
| `Alt+Shift+F` | **Fill page** (text, selects, radios, checkboxes, ARIA comboboxes, rich-text editors, Resume PDF) |
| `Alt+Shift+Z` | **Undo** the last fill |
| `Alt+Shift+N` | **Next Red** — scroll to & focus the next unfilled/yellow field |
| `Alt+Shift+P` | **Open Side Panel** companion (stays open across multi-step forms, with quick-copy chips) |

A compact floating AutoFill bar also appears in the bottom-right corner on pages with forms (can be dismissed per tab or toggled off in Settings).

- **Colors:** **Green** = filled confidently, **Yellow** = filled—please check, **Red** = fill yourself (extension will learn your answer when you leave the field).
- **Templates in answers:** Learned answers and cover letters support `{{company}}`, `{{role}}`, `{{today}}`, `{{full_name}}`, `{{first_name}}`, `{{email}}`, etc.
- **Multi-profile & repeating sections:** Create separate profiles (e.g., *Full-Stack*, *ML Intern*) and add multiple Work Experience / Education entries.

## Privacy Guards
- Never fills or learns passwords, OTPs, credit cards, Aadhaar/PAN/SSN/passport numbers, or PINs (`AF_SECRET`).
- Never fills your details into Emergency Contact, Manager, or Reference sections (`AF_OTHER_PERSON`, checked against both field labels and section headings).
- Gender, Date of Birth, and Pronouns are marked sensitive and always left for you.
- Add domains (e.g. `mail.google.com`, banking sites) under **Ignored / blocked domains** to disable watching/floating bar there.

## Development & Tests
Run the unit test suite (requires Node.js 18+):
```sh
node --test
```

## Files
| File | What it does |
|---|---|
| `manifest.json` | MV3 extension config, side panel, and 4 keyboard shortcuts |
| `src/storage.js` | Multi-profile migration, serialized pending queue, IndexedDB resumes, local file sync |
| `src/fields.js` | Field dictionary, synonyms, sensitive & other-person guards |
| `src/matcher.js` | Label/context extraction, confidence scoring, templates, alias/multi-option matching |
| `src/content.js` | Form scanner (Shadow DOM, comboboxes, checkboxes, rich text, file attach), Undo, floating bar |
| `background.js` | Cross-frame orchestration, shortcuts, badge & resume bridge |
| `popup.*` / `sidepanel.*` | Fill/Undo/Next controls, quick-copy chips, inline editing of learned answers |
| `options.*` | Multi-profile editor, Work/Education repeaters, Resume PDFs, local file sync, rules table |
| `tests/matcher.test.js` | Unit tests for matching, guards, templates, and multi-entry resolution |
