# Plate Copilot

**Know what to take before you reach the mess counter.**

Built by a hostel student, for hostel students.

Plate Copilot is a mess food copilot for Indian college students in hostels, aged 18 and over. It runs in your phone browser, reads the weekly mess menu, suggests what to take at each meal, and logs what you ate from one photo or one sentence.

**[Try the live app](https://plate-copilot-hqqkegvtoa-el.a.run.app)**. No login is needed.

![Plate Copilot screens](docs/images/screens.png)

> All amounts are estimates for general meal planning, not medical advice.

## What it does

- **Reads the mess menu** from a photo, PDF, or pasted website link.
- **Suggests what to take** at the next meal, shown on a 3D steel tray.
- **Finds the food on a plate** from one photo and estimates each amount. You check it, fix anything that's wrong, then log it.
- **Understands plain requests** in English, Hindi or a mix, such as "do roti, dal aur thoda dahi" or "make that 2 roti".
- **Tracks food from outside the mess.** "Ate 3 biscuits" asks which ones. It also reads barcodes and nutrition labels.
- **Tracks calories, protein, carbs, fat and water** against your goal for the day, the week and the month. Tap any day in the calendar to see what you ate.

## How it works

![Architecture](docs/images/architecture.png)

Gemini recognises and chooses. Plain code calculates, so a model never adds up calories or sets a target.

| Job | Model |
|---|---|
| First reading of a plate photo, menus, day plans, requests | `gemini-3.1-flash-lite` |
| Second, separate reading of a plate photo, which corrects names and amounts | `gemini-4-hydrogen`, with `gemini-3.5-flash` when Google refuses the call |
| One retry for harder requests, or when the first attempt fails its checks | `gemini-4-hydrogen`, with `gemini-3.5-flash` when Google refuses the call |

Google refuses most `gemini-4-hydrogen` calls from the live app's new Cloud project, so `gemini-3.5-flash` does most of the work in the last two rows there. The accuracy figure below was measured with `gemini-4-hydrogen`.

A React app talks to a Node.js and Express server. Both run in one container on Google Cloud Run. More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/api-contract.md](docs/api-contract.md).

## Run it on your computer

You need [Node.js 22](https://nodejs.org) or newer and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

```sh
git clone https://github.com/SILENT-robo/plate-copilot.git
cd plate-copilot
npm install
```

Copy `.env.example` to `.env` and put your key in it, or set the key in the same terminal. A free key works, but its daily limits are small.

```sh
# macOS or Linux
export GEMINI_API_KEY="your-key"
```

```powershell
# Windows PowerShell
$env:GEMINI_API_KEY="your-key"
```

Then build and start the app, and open http://localhost:8080.

```sh
npm run build
npm start
```

For development, use `npm run dev`. To run the tests, use `npm test`. Tests don't need a key.

Never commit your key. `.env` files are already ignored by git.

## Deploy to Cloud Run

With the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) signed in, billing on, and the Vertex AI API enabled:

```sh
gcloud run deploy plate-copilot \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --set-env-vars GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID
```

The service's account needs the Vertex AI User role. No API key is needed this way.

## Settings

Everything except Gemini access is optional.

| Variable | Default | What it does |
|---|---|---|
| `GEMINI_API_KEY` | none | Gemini access with a key |
| `GEMINI_BACKUP_API_KEY` | none | Paid backup key used only for the second, careful photo reading (`gemini-4-hydrogen`) after Vertex AI refuses that call (or for all calls when neither Vertex AI nor `GEMINI_API_KEY` is set) |
| `GEMINI_BACKUP_KEY_IS_FREE` | `false` | Set to `true` only if `GEMINI_BACKUP_API_KEY` is a free key, so the free-service privacy notice is shown |
| `GEMINI_SPARE_API_KEY` | none | Optional free spare key; takes over permanently if `GEMINI_BACKUP_API_KEY` is invalid, revoked, expired, or its project is disabled, or for 1 hour if its prepaid credit runs out or billing is off (never on plain rate limits or daily quota). Shows the free-service privacy notice while set |
| `GEMINI_LAST_RESORT_API_KEY` | none | Optional free Gemini Developer API key tried once after Vertex AI fails for good on main calls (15 s photos/menus, 8 s others; never on 400, safety blocks, cancels, second photo reading, or food shapes). Shows the free-service privacy notice while set |
| `GEMINI_LAST_RESORT_MODEL` | `gemini-3.1-flash-lite` | Model used with `GEMINI_LAST_RESORT_API_KEY` |
| `GOOGLE_GENAI_USE_VERTEXAI` | `false` | Set to `true` to use Vertex AI instead |
| `GOOGLE_CLOUD_PROJECT` | none | Your project ID, needed with Vertex AI |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location |
| `PORT` | `8080` | Port the server listens on |
| `GEMINI_PORTION_MODEL` | `gemini-4-hydrogen` | Model for the second reading of a photo |
| `GEMINI_FIND_MODEL`, `GEMINI_MENU_MODEL`, `GEMINI_PLAN_MODEL`, `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` | Model for each job |
| `GEMINI_COMMAND_STRONG_MODEL` | `gemini-4-hydrogen` | Model for harder requests |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash` | Fallback model on Vertex AI when `gemini-4-hydrogen` is refused or fails (`"none"` turns it off) |
| `FALLBACK_PHOTOS_PER_DAY` | `80` | Daily cap per server process for fallback photo readings (reset at midnight in Los Angeles) |
| `FALLBACK_REQUESTS_PER_DAY` | `300` | Daily cap per server process for fallback requests in total (reset at midnight in Los Angeles) |
| `ACCOUNTS_GCS_BUCKET`, `SESSION_SECRET` | none | Storage bucket and cookie secret for optional account backup |
| `MAX_UPLOAD_BYTES` | `10485760` | Largest upload, in bytes |
| `RATE_LIMIT_IP_PER_MIN`, `RATE_LIMIT_IP_PER_DAY` | `30`, `600` | Request limits per network |
| `RATE_LIMIT_DEVICE_PER_MIN`, `RATE_LIMIT_DEVICE_PER_DAY` | `15`, `100` | Request limits per phone |

## Privacy

- Age, sex, weight, height, allergies and dislikes are never sent to Gemini.
- Photos, menus and voice clips go to Gemini to be read. The server doesn't save them.
- When `GEMINI_LAST_RESORT_API_KEY` or `GEMINI_SPARE_API_KEY` is set, or `GEMINI_BACKUP_KEY_IS_FREE=true`, if Google's paid service is down, photos, menus and requests can go to Google's free Gemini service, which may use them to improve its products, and people may review them. Don't photograph faces or personal papers.
- Menu link: opened by the server once, never stored or logged.
- If a packaged product isn't in the app, its name or barcode is looked up on Open Food Facts.
- Your meal history stays in the browser unless you sign in for a backup.

## Where the numbers come from

[data/dishes.csv](data/dishes.csv) holds over 170 common mess dishes. Its nutrition values are typical estimates written with Gemini for this project, not lab measurements, and the app labels them "Typical value". Dishes that aren't in the table use a live guess labelled "Gemini estimate".

Packaged food comes from [Open Food Facts](https://world.openfoodfacts.org): 162,883 products, 14,553 of them sold in India. See [data/PRODUCTS.md](data/PRODUCTS.md).

## How well it reads a plate

Named dishes correctly in 67 of 72 readings (36 dishes on 7 real mess plates, each photo read twice, version 00035).

The same plates were also used while building the app. Dishes nobody could name for sure were left out. The app's owner confirmed 4 of the names, and the rest were read from the photos during testing. Portions were not weighed.

## Folders

| Folder | What's inside |
|---|---|
| `client/` | React app |
| `server/` | Express server and Gemini calls |
| `data/` | Dish table, packaged food and the list of actions the bar can take |
| `docs/` | Architecture, API and design notes |

## Who made it

Made by [SILENT-robo](https://github.com/SILENT-robo) for Gemini 4 Sprints, Hyderabad Edition, December 2026. The app's code was written in Google Antigravity by Gemini Helium, Gemini 4 Neon and Gemini 4 Hydrogen.

## Licence

The code is under the [Apache License 2.0](LICENSE). The packaged food database, `data/products.sqlite.gz`, contains information from Open Food Facts and is available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The two fonts, Schibsted Grotesk and Mukta, are under the SIL Open Font License 1.1.
