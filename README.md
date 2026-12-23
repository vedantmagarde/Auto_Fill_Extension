# Personal Job AutoFill (local only)

A private Chrome/Edge extension that fills job application forms (career portals, Google Forms,
Microsoft Forms, Workday-style pages) from your profile, and **learns answers from what you type**.

- No server, no account, no tracking. Data lives in this browser's local extension storage on your laptop.
- Never clicks Submit. You always review first.

## Install (2 minutes)
1. Extract this folder to `C:\CODES__SSD512\Auto_Fill_Extension` (so `manifest.json` is directly inside it).
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and pick `C:\CODES__SSD512\Auto_Fill_Extension`.
5. The profile page opens. Fill in your details and click **Save profile**.
6. Pin the extension (puzzle icon → pin) so the button is always visible.

## Use
- Open an application form, click the extension → **Fill this page** (or press **Alt+Shift+F**).
- Colors: **green** = filled, **yellow** = filled but please check, **red** = fill it yourself.
- Type answers into the red fields as usual. The extension remembers them; a blue number appears on its icon.
- Click the extension again. Under **Learned from your typing**, choose for each answer:
  - *Remember this answer (all sites)*: the exact text is reused whenever a similar question appears.
  - *Remember this answer (only this site)*: for answers specific to one company/portal.
  - *Profile field: …*: it was really e.g. your phone number; this links the new wording to that field.
  Then click **Save checked**.
- Multi-step forms: click **Fill** again on each step.

## Edit / backup
- Profile page (right-click the icon → Options): edit profile, view/edit/delete learned answers, settings.
- **Export backup** saves everything to a JSON file. Keep it somewhere safe (it contains your personal data).
- After changing code files, click the reload ↻ button on the extension card in `chrome://extensions`.

## What it deliberately does NOT do
- Fill passwords, OTPs, card numbers, Aadhaar/PAN/SSN/passport numbers (never learned either).
- Auto-fill gender / date of birth: marked sensitive, always left for you.
- Put your details in "Reference / emergency contact / manager" fields.
- Submit forms.

## Teaching it new wording
If a site words a question strangely, you can either just type it once and save it from the popup,
or add a synonym regex in `src/fields.js` (the `re: [...]` list of the field), then reload the extension.

## Files
| File | What it does |
|---|---|
| `manifest.json` | Extension definition |
| `src/fields.js` | Field dictionary + synonyms (edit this to add wordings) |
| `src/matcher.js` | Reads labels from the page, scores matches, fuzzy matching |
| `src/content.js` | Finds fields, fills them, watches your typing to learn |
| `background.js` | Runs the fill in all frames, keyboard shortcut, badge |
| `popup.*` | Fill button, results, save learned answers |
| `options.*` | Profile editor, learned answers, backup |

## Known limits (v1)
- Custom dropdowns that are not real `<select>` or radio groups (searchable "type and pick" boxes,
  Google Forms dropdowns) are marked red for you to do by hand.
- Resume file upload is not automated yet.
- Data is stored unencrypted in the browser profile (like Chrome's own autofill). Keep your Windows login protected.
