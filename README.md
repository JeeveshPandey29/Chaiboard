# BestieNook 🏡✨

A cozy shared room app for you and your besties — **no login required, just a shareable link**. Everything persists on disk and syncs in real time!

## What's Inside Each Room
- **Shared To-Do List** — drag-and-drop reorder, tags, priority dots, assignee, filters, search, live progress bar
- **Places to Visit (Bucket List)** — polaroid cards for cafés, trips, concerts, and movies with heart voting & status (`Dreaming` → `Planned` → `Visited!`)
- **Live Collaborative Whiteboard** — smooth pen/marker/eraser, live stroke streaming, draggable pastel sticky notes, emoji stickers, **live named cursors**, undo/redo (`Ctrl+Z` / `Ctrl+Y`), PNG export
- **Shared Lined-Paper Notebook** — auto-saving scratchpad for itineraries, packing lists, & inside jokes
- **Trip / Hangout Countdown Banner** — live ticking countdown synced across everyone
- **Share Link + QR Code** — copy link or scan directly with a phone camera
- **Room Settings** — change paper theme, set/remove **PIN lock**, **Duplicate Room**, **Backup JSON**, or **Delete Room**
- **Admin Dashboard (`/admin`)** — password-protected overview of every room, online counts, reset forgotten PINs, clear whiteboards, delete individual rooms, or clean up old inactive rooms

## Run Locally
```bash
npm install
npm start
```
- Home: `http://localhost:3000`
- Admin Dashboard: `http://localhost:3000/admin`
- Copy `.env.example` to `.env` if you want to set your own `ADMIN_PASSWORD` (otherwise a strong password is auto-generated and saved in `data/.admin-password` and printed in the terminal when the server starts).

## Why Does My Link Say `localhost`? How Do I Put It Online?
Right now the app is running **only on your computer**, so links start with `http://localhost:3000/room/cutiee`.
- **Same Wi-Fi friend:** Open the **🔗 Share Link** modal — it shows your same-Wi-Fi link (like `http://192.168.1.x:3000/room/cutiee`)!
- **Friends anywhere in the world:** Deploy free so you get a real `https://your-app.onrender.com/room/cutiee` link:
  1. Push this folder to a **GitHub** repo.
  2. Go to [render.com](https://render.com) → **New → Blueprint** (or **Web Service**) and select your repo.
  3. Set environment variables:
     - `ADMIN_PASSWORD` = your secret admin password
     - `PUBLIC_URL` = your Render URL (optional; e.g. `https://bestienook.onrender.com`)
  4. Click **Deploy**!
  > Tip: On Render's free tier, attach a persistent disk mounted at `/data` with `DATA_DIR=/data` so your rooms never reset on redeploy/spin-down. (Railway and Fly.io also work out of the box using the included `Dockerfile`!)
