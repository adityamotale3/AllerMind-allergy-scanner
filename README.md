# SAllerMind— AI Allergy & Diet Guard (v1.0 MVP)

**SafeBite** is a full-stack, mobile-first web application that helps people with food allergies and strict dietary lifestyles verify packaged foods and raw ingredient lists in real time. Users save their personal restriction profile, scan product barcodes or paste ingredient labels, and receive an instant **Safe / Unsafe / Incomplete Data** safety verdict backed by a hybrid rule-and-AI engine.

---

## 1. The Problem & Product Vision
- **User Pain Point:** Shoppers with allergies or dietary restrictions (e.g., *Dairy, Vegan, Peanuts, Tree Nuts, Gluten, Soy, Eggs, Shellfish, Fish, Sesame*) struggle to spot hidden ingredient derivatives (such as *whey, casein, lactose, ghee, or tahini*) and minor label typos on crowded grocery labels.
- **Product Goal:** Build a fast, mobile-friendly portal that combines deterministic allergen and dietary rules with AI semantic reasoning and resilient fallback handling so scans still work even during API slowdowns or missing barcode entries.

---

## 2. Core Features Built
- **User Authentication & Persistent Profiles:** Secure registration and login (`bcryptjs` password hashing + `jsonwebtoken` session auth) with real-time allergy/diet chip toggles and custom restriction inputs.
- **Resilient Two-Layer Hybrid Safety Engine:**
  - **Layer 1 — Instant Rule & Typo Engine (`<1ms`, 0 API calls):** Bidirectional matching across major allergen families and dietary rules (including `Vegan`, `Dairy`, `Peanuts`, `Tree Nuts`, `Gluten/Wheat`, `Soy`, `Eggs`, `Shellfish`, and `Fish`), expanded typo variants (such as `"yougurt"`, `"yoghurt"`, and `"yogourt"`), and 1-character edit-distance checks (`isCloseTypo`) for words of 4 or more letters.
  - **Layer 2 — Cloud AI Semantic Reasoning (`Gemini API`):** Evaluates complex dietary rules and edge-case ingredients using structured JSON outputs, with retry attempts and timeout handling so `503` traffic spikes or timeouts fall back cleanly to deterministic rules.
- **Barcode Scanning & Lookup Fallback:** Supports camera scanning (`html5-qrcode` with a native `BarcodeDetector` fallback) plus manual barcode entry and Open Food Facts product lookup (`/api/v0/product/<barcode>.json`), returning an `UNKNOWN` (*Incomplete Data*) guide to paste ingredients manually when a barcode is missing or lacks ingredient text.
- **Raw Ingredient Label Analyzer:** Allows users to paste or type any ingredient list directly when a barcode is unavailable or unverified, complete with sample presets for quick testing.
- **Scan History Log:** Automatically records completed barcode checks to MongoDB with timestamps and color-coded `SAFE` / `UNSAFE` badges.

---

## 3. Tech Stack & Architecture
- **Frontend:** Vanilla HTML5, self-contained CSS3, and Vanilla JavaScript (`public/index.html`) plus local `html5-qrcode` support (`public/html5-qrcode.min.js`) with CDN fallback.
- **Backend:** Node.js + Express (`backend.js`) serving both REST APIs and static frontend assets on `http://localhost:3000`.
- **Database:** MongoDB + Mongoose (`User` and `ScanHistory` collections).
- **AI & Data APIs:** Google AI Studio (`gemini-2.5-flash` configurable via `GEMINI_MODEL` over REST) and Open Food Facts API.

---

## 4. Product & Engineering Milestones (Build Journey)
1. **Local Infrastructure & Database Setup:** Configured a local Node.js/Express environment and connected MongoDB locally on macOS (`mongodb://localhost:27017/allergy-app`).
2. **Full-Stack MVP & Frontend Stability Fixes:** Built JWT-authenticated REST endpoints (`/api/auth/signup`, `/api/auth/login`, `/api/users/allergens`, `/api/scan`, `/api/check-text`, `/api/history`) paired with a mobile-first card UI, resolved `404` and script parsing errors (including `submitAuth is not defined`), and added camera + manual barcode/text workflows.
3. **Allergen Family, `Vegan` & Typo Handling:** Added a dedicated `vegan` ingredient family alongside allergen families, expanded common misspellings (such as `"yougurt"`), and added close-typo matching for words of 4+ characters.
4. **Barcode Lookup & Resilience Hardening:** Fixed the Open Food Facts lookup URL path, added graceful `UNKNOWN` fallback messaging for unfound or incomplete barcodes, and added retry + timeout handling around Gemini calls so `503` errors and timeouts do not break scans.
5. **LLM Benchmarking & Memory Optimization:**
   - Prototyped local open-weight LLM inference via **Ollama** on Apple Silicon.
   - Identified unified GPU memory limits (`kIOGPUCommandBufferCallbackErrorOutOfMemory`) during heavy multitasking and kept Layer 2 anchored on **Google AI Studio (`gemini-2.5-flash`)** with deterministic fallback to avoid local GPU out-of-memory errors.

---

## 5. How to Run Locally

### Prerequisites
- [Node.js](https://nodejs.org) installed
- MongoDB running locally on `localhost:27017`
- An API key from [Google AI Studio](https://aistudio.google.com)

### Setup & Launch
1. **Install dependencies:**
   ```bash
   cd ~/Desktop/allergy-app
   npm install

   Configure your API key and model:
Set GEMINI_API_KEY (and optionally GEMINI_MODEL=gemini-2.5-flash) in your environment or backend.js.

Start MongoDB (Terminal Tab 1):

Bash
mongod --dbpath ~/mongodb-data
Start the SafeBite server (Terminal Tab 2):

Bash
cd ~/Desktop/allergy-app && node backend.js
Open in browser: Visit http://localhost:3000 (use Cmd + Shift + R after frontend edits to clear cached pages).

6. v1.1 Product Roadmap
MongoDB Barcode Caching & .env Hardening: Cache barcode lookup results in MongoDB to reduce external calls, and move secrets/keys into a .env file excluded by .gitignore.

Ingredient & Health Breakdown Cards: Plain-English explanations of technical additives, cultures, and cross-contamination risks.

Photo Label OCR (Gemini Vision): Snap or upload a photo of a physical product label when a barcode is missing.

Cloud Deployment (HTTPS): Migrate database to MongoDB Atlas and deploy on a cloud host for live mobile testing.

Disclaimer: SafeBite is an informational prototype. Always verify physical product packaging before consuming.
