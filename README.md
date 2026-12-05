# PC Timer — Personal Computer Shop System

A lightweight, zero-dependency computer shop timer, voucher system, and lock screen for Windows.

## Quick Start
1. Double-click **`start-all.bat`** to launch both the local server and the Windows lock screen agent.
2. Open the **Admin Dashboard** in your browser:
   - On this PC: `http://localhost:3000/admin`
   - On your phone (same Wi-Fi): `http://<your-pc-ip>:3000/admin` (the exact URL is shown in the server window and inside Admin Settings).
   - **Default Admin PIN:** `1234` (change this in Settings!).
3. Upload your **Payment QR code** (GCash / Maya / Bank) in the Admin Dashboard so it appears on the lock screen.

## How It Works
- **Banked Time**: Time added to your brother's account (directly or via voucher) is stored as a balance. When he clicks **Pause & Lock** on the floating timer, his remaining time pauses and is saved for later.
- **Warnings**: Pop-up alerts appear at **30 min**, **10 min**, and **5 min** remaining.
- **Lock & Auto-Shutdown**: At `00:00:00`, the fullscreen lock screen appears with your QR code and voucher box. If no time is added within **10 minutes**, the PC shuts down automatically.

## Making It Tamper-Resistant (Recommended)
1. **Create a separate Standard (non-Admin) Windows user account** for your brother so he cannot uninstall files, edit `store.json`, or kill Admin-owned processes.
2. **Allow Phone Access through Windows Firewall** (run once in Admin PowerShell):
   ```powershell
   New-NetFirewallRule -DisplayName "PC Timer Web" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
   ```
3. **Auto-start on Login**:
   - Open **Task Scheduler** → Create Task:
     - Trigger: **At startup** → Action: `node.exe` with argument `"d:\AA JOB JOB\projects\pc-timer\server.js"` (run whether user is logged on or not, under your Admin account).
     - Second Task for his account: Trigger **At log on** (for his user) → Action: `powershell.exe` with arguments `-ExecutionPolicy Bypass -WindowStyle Hidden -File "d:\AA JOB JOB\projects\pc-timer\client.ps1"`.

