# VaniCare — Voice-First Rural Medical Dialect Translator (PWA)

VaniCare is a mobile-first Progressive Web App (PWA) designed to bridge the communication gap between rural Indian patients who speak regional dialects (such as **Dharwad Kannada**, **Udupi Kannada**, **Bhojpuri**, and **Rural Marathi**) and doctors.

## Features

1. **Patient Mode (Zero-Typing, Voice-First UI)**
   - Built for non-literate accessibility: zero text inputs, zero small dropdowns, minimum `64px` high-contrast touch targets, and spoken voice guidance in the patient's selected dialect.
   - Massive pulsing **"Tap & Speak"** microphone workflow (`Idle → Listening → Translating → Speaking to Doctor`) plus one-tap visual symptom voice shortcuts.
   - **Dialect-Aware Speech & Clinical AI**: Dynamically injects volunteer-trained regional idioms (`dictionary_context`) into **Gemini Multimodal Audio** (or Browser Web Speech / Demo Fallback when no API key is configured).
   - **Doctor View Card**: Displays Detected Dialect & Matched Local Terms, AI Clinical Translation (English, Hindi, Standard Kannada, or Tamil), AI-Extracted Symptoms, and Urgent Triage Alerts.
   - **Mandatory Spoken Output + Two-Way Doctor Reply**: Automatically speaks the clinical translation aloud via `/api/tts` (**ElevenLabs** when configured with an `sk_...` key, or built-in Cloud/Browser TTS) with **Replay**, **Speak Slower (0.8x)**, and AI-powered **Doctor Reply (Voice-to-Voice)** back into the patient's local dialect.

2. **Volunteer Train AI Studio (Crowdsourced Dialect Engine)**
   - Select existing dialects or add new regional dialects.
   - Record real voice samples via browser `MediaRecorder` with live audio waveforms, timer, and audio playback preview.
   - Map local idioms to standardized medical meanings and symptom categories, immediately persisting to `localStorage` + backend JSON store (`data/runtime-dialects.json`) and updating the active `dictionary_context`.
   - Includes a **Dharwad vs. Udupi Kannada Side-by-Side Comparison**, upvote verification, and password-protected deletion (`VOLUNTEER_DELETE_PASSWORD`).

---

## How Others Can Run It from GitHub

### Option 1: Run Locally (Windows / macOS / Linux)
Requires **Node.js 20+** (`https://nodejs.org`).

```bash
git clone https://github.com/<YOUR-USERNAME>/<YOUR-REPO-NAME>.git
cd <YOUR-REPO-NAME>
npm install
npm run dev
```

Open **http://localhost:5173** in your browser (API runs on `http://localhost:3001`).

*(On Windows PowerShell, if script execution policy blocks `npm`, run `npm.cmd install` and `npm.cmd run dev`.)*

### Option 2: Run in Browser via GitHub Codespaces (Zero Local Setup)
1. Open the repository on GitHub and click **Code → Codespaces → Create codespace on main**.
2. Once the terminal opens, run:
   ```bash
   npm install
   npm run dev
   ```
3. Click the forwarded **Port 5173** HTTPS link in the **Ports** tab (HTTPS also enables mobile/browser microphone access automatically).

### Option 3: Production Build & Mobile Testing
```bash
npm run typecheck
npm test
npm run build
npm start
```
To test on a phone with microphone + PWA install support over HTTPS:
```bash
npx localtunnel --port 3001
```

---

## Optional API Keys & Configuration

VaniCare works out of the box with **zero API keys** (using Browser Voice + built-in clinical glossary fallback). To enable live Gemini AI & ElevenLabs voices, either click **API Keys** in the app header or copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

- `GEMINI_API_KEY` — Enables live regional audio transcription, AI clinical translation, symptom extraction, triage alerts, and doctor-to-patient dialect replies.
- `ELEVENLABS_API_KEY` — Optional secret key starting with `sk_` for ElevenLabs multilingual TTS (falls back to built-in cloud/browser TTS automatically).
- `OPENAI_API_KEY` — Optional fallback clinical translation key.
- `VOLUNTEER_DELETE_PASSWORD` — Admin password required to delete volunteer-trained entries in Volunteer Mode (defaults to `scalarxflowhackathon` unless overridden in `.env`).
