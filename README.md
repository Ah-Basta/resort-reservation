# Resort reservation portal

If you are on Windows, follow the [Windows setup](#windows-setup); you do not need to put the repository in Documents or know its full path. The [Linux setup](#linux-setup) is only for Linux computers. Each guided setup creates the database, adds sample resort listings, configures the app, and creates the first system administrator.

> **Important:** Setup replaces the `resort_reservation` database. Any reservations, accounts, or other data already in that database will be permanently deleted. Use it for a new installation or when you intentionally want to start over.

## 1. Install the required programs

Open Terminal and install PHP, MySQL, Composer, and Node.js:

```bash
sudo apt update
sudo apt install -y php-cli php-mysql mysql-server composer nodejs npm
```

The project needs PHP 8 or newer and Node.js 18 or newer. Check the versions:

```bash
php -v
node --version
```

If `node --version` shows a version lower than 18, install a current LTS version of Node.js from [nodejs.org](https://nodejs.org/), then continue.

## 2. Open the project folder in Terminal

Open this repository in VS Code, then choose **Terminal → New Terminal**. The terminal opens in the project folder, wherever you cloned it; you do not need to use a Documents path. The setup and start scripts also find the project root from their own file locations, so they work when invoked by an absolute path.

## 3. Set up the database and administrator

Run the guided setup:

```bash
bash scripts/setup-local.sh
```

The script will:

1. Ask for and check the system administrator's name, email, and phone number.
2. Ask you to confirm before replacing the `resort_reservation` database.
3. Start MySQL and install the project's PHP and JavaScript dependencies.
4. Create the database, all current tables, and sample resort listings.
5. Generate and save the database password and app security key in `.env`.
6. Test the database connection and create the system administrator.

When setup finishes, **save the temporary administrator password** shown in Terminal. It is shown only once. You will change it after signing in.

If the script asks for your computer password, enter the same password you use when running other `sudo` commands. The password will not appear as you type.

## 4. Start the website

Run:

```bash
bash scripts/start-local.sh
```

Before starting the website, the script checks that MySQL is reachable and the configured app database and tables exist. If the database is missing, it tells you to run `bash scripts/setup-local.sh` to create it. Setup replaces the database, so do not run it if you need to keep existing data. During local development, sign-in requests from `localhost`, `127.0.0.1`, or `::1` are accepted on any port, including when Vite selects another port because 5173 is busy. The configured ngrok development URL is accepted too.

Keep the Terminal window open while you use the website. Open the address shown by the command, normally [http://localhost:5173](http://localhost:5173).

Go to the system administrator sign-in page at [http://localhost:5173/#/system-admin](http://localhost:5173/#/system-admin), sign in with the email and temporary password from setup, and change the password immediately.

To stop the website, press **Ctrl+C** in the Terminal window.

## Start over later

To recreate the database and administrator from scratch, run `bash scripts/setup-local.sh` again and confirm the warning. This permanently deletes all data currently in the app database.

The setup script saves a backup of an existing `.env` file before updating its database settings. Do not share `.env`; it contains private credentials.

## If setup reports an error

- **MySQL could not start:** run `sudo systemctl start mysql`. Do not rerun setup unless you intend to replace the database.
- **MySQL rejected the app credentials:** check that `RESORT_DB_USER` and `RESORT_DB_PASSWORD` in `.env` match the MySQL app account. Do not rerun setup unless you intend to replace the database; setup deletes existing app data.
- **`php-mysql` or PDO MySQL is missing:** install it with `sudo apt install php-mysql`.
- **Node.js is older than version 18:** install the current LTS version from [nodejs.org](https://nodejs.org/).

The Linux setup script does not delete the database unless you confirm by typing `RESET`.

If the startup check reports missing sign-up tables or columns, a database created by an older version needs its corresponding migration. Back up the database first, then apply only migrations for objects that are missing; do not rerun migrations that have already been applied. For a new installation, use the guided setup instead.

Existing installations should apply the login activity and cooldown migration once:

```bash
sudo mysql --protocol=socket < database/login-security-activity-migration.sql
```

Existing installations should apply the lockout escalation migration once:

```bash
sudo mysql --protocol=socket < database/login-lockout-escalation-migration.sql
```

Existing installations should also create the internal team-message table once:

```bash
sudo mysql --protocol=socket < database/team-messages-migration.sql
```

Fresh installations already include these tables and columns. Manager reports show successful logins, failed attempts, source IP addresses, and recorded manager-change details. After ten incorrect passwords from an IP address, sign-in from that IP is paused for 30 seconds. After each cooldown, the counter starts a new ten-try cycle and the next lockout doubles the wait, up to 24 hours. The counter and escalation level reset after 24 hours without a failed password from that IP. This is stored in the local database and does not require a third-party service.

Guest reservations start as **Pending** and are not treated as booked inventory until staff, a manager, or a system administrator confirms them. Those roles can review guest contact details, change dates and times, confirm, or cancel reservations. Confirming checks for overlapping confirmed bookings; the public availability list then marks those dates unavailable. Reservation changes are recorded in reservation history.

The login reports use the IP address supplied by the web server and mask unknown account identifiers. The new security features do not send login data to an external service. If the app is later placed behind a reverse proxy, configure that proxy deliberately before relying on IP-based cooldowns; the app does not trust client-supplied forwarding headers.

Guest and manager phone forms support the Philippines, United States, United Kingdom, Australia, and Singapore. Numbers are validated by country-specific length and prefix rules, then stored in international format (for example, `+639123456789`). This is local validation; it does not verify carrier or ownership and does not contact a third-party service.

Guests can reserve available accommodations with arrival and departure dates and times, a guest count, and an explicit Terms & Services acceptance. The system records the acceptance in reservation history; online payment is not collected.

On Windows, apply the migration to an existing installation from PowerShell in the project folder:

```powershell
Get-Content .\database\login-security-activity-migration.sql | mysql --user=root --password
```

Apply the lockout escalation migration to an existing Windows installation with:

```powershell
Get-Content .\database\login-lockout-escalation-migration.sql | mysql --user=root --password
```

Create the team-message table on an existing Windows installation with:

```powershell
Get-Content .\database\team-messages-migration.sql | mysql --user=root --password
```

Accommodation add-ons are stored per area and copied into reservations with their selected quantities and prices. The app account needs `DELETE` permission on `accommodation_addons` to replace the add-on list when editing a room. Fresh installations grant this permission automatically. For existing installations, rerun the idempotent add-ons migration below with an administrator database account to grant it.

On Linux:

```bash
sudo mysql --protocol=socket < database/accommodation-addons-migration.sql
```

On Windows, run from PowerShell in the project folder:

```powershell
Get-Content .\database\accommodation-addons-migration.sql | mysql --user=root --password
```

Reservation discounts, refund calculations, and refund ledger entries are included in fresh installations. Existing installations must apply the adjustments migration once:

```bash
sudo mysql --protocol=socket < database/reservation-adjustments-migration.sql
```

## Windows setup

### 1. Install the required programs

Open the cloned repository in VS Code, then start VS Code **as Administrator** (right-click VS Code and choose **Run as administrator**). Choose **Terminal → New Terminal** and run this one command:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\install-prerequisites.ps1"
```

Use `.\scripts\...` (including the dot) while your terminal is in the cloned repository folder. Do not enter `\scripts\...` by itself. The script installs anything missing, enables PHP's `pdo_mysql` and `zip` extensions, and opens the Composer installer if needed. If MySQL Server needs configuration, complete the MySQL Configurator window and choose and remember a `root` password. When the script says prerequisites are ready, close and reopen the VS Code terminal.

### 2. Set up the database and administrator

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\setup-local.ps1"
```

The script asks for the first system administrator's name, email, and phone number. It then asks you to type `RESET` before replacing the app database. MySQL will prompt for the `root` password you chose during MySQL installation; the password will not appear as you type.

The script installs the project dependencies, recreates the database and sample listings, generates matching app credentials, checks the connection, and creates the system administrator. **Save the temporary administrator password** shown at the end; it is displayed only once.

### 3. Start the website

Open a regular VS Code terminal in the project folder and run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```

Before starting the website, the script checks that MySQL is reachable and the configured app database and tables exist. If the database is missing, it tells you to run setup to create it. Setup replaces the database, so do not run it if you need to keep existing data.

Keep the window open while you use the website. Open [http://localhost:5173](http://localhost:5173), then go to [http://localhost:5173/#/system-admin](http://localhost:5173/#/system-admin). Sign in with the email and temporary password from setup and change the password immediately.

To stop the website, press **Ctrl+C** in PowerShell.

To recreate the database later, run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local.ps1` again and confirm the warning. This permanently deletes all data currently in the app database. The script saves a backup of an existing `.env` before updating its database settings.

If PowerShell says the MySQL service cannot be started, make sure you opened PowerShell as Administrator and try setup again. If MySQL asks for a password and rejects it, enter the MySQL `root` password from installation, not your Windows password.
