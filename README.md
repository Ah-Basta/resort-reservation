# Resort reservation portal

## Requirements

You need PHP 8+ with the PDO MySQL extension, MySQL, Node.js (npm is included), and Composer. If any are missing, install them before continuing:

- **Ubuntu/Debian:** `sudo apt update && sudo apt install php-cli php-mysql mysql-server composer`. Install Node.js 18+ from [nodejs.org](https://nodejs.org/).
- **Other Linux distributions:** install the same requirements with your distribution's package manager.
- **Windows:** install [PHP for Windows](https://windows.php.net/download/), [MySQL Installer](https://dev.mysql.com/downloads/installer/), [Node.js](https://nodejs.org/), and [Composer](https://getcomposer.org/download/). Add PHP, MySQL, Node.js, and Composer to `PATH`; make sure PHP's `pdo_mysql` extension is enabled.

The steps below assume you have opened a terminal in the project directory.

## Linux setup

### 1. Install project dependencies

Run these commands if this is your first setup or dependencies are missing:

```bash
npm install
composer install
```

### 2. Start the database

Run these commands to start the local server

```bash
sudo systemctl start mysql
```
To automatically start the server when Linux boot up (optional)

```bash
sudo systemctl enable mysql
```

### 3. Create and seed the database

On Ubuntu/Debian, import the schema and sample data with:

```bash
sudo mysql < database/schema.sql
sudo mysql < database/seed.sql
```

Create a separate MySQL account for the app. Open MySQL:

```bash
sudo mysql
```

At the MySQL prompt, run these statements, replacing the example password with a unique one. Then type `exit`.

```sql
CREATE USER 'resort_app'@'127.0.0.1' IDENTIFIED BY 'choose-a-unique-local-password';
GRANT SELECT, INSERT, UPDATE ON resort_reservation.* TO 'resort_app'@'127.0.0.1';
GRANT DELETE ON resort_reservation.account_identifier_blocks TO 'resort_app'@'127.0.0.1';
```

### 4. Configure the app

Exit the mysql command interface and the copy the example configuration and generate an app key:

```bash
cp .env.example .env
php -r 'echo bin2hex(random_bytes(32)), PHP_EOL;
```

Edit `.env`. Set `RESORT_DB_PASSWORD` to the MySQL app-account password and `RESORT_APP_KEY` to the generated 64-character key.

### 5. Create the first system administrator

Run this once, replacing the example name, email, and phone number:

```bash
php scripts/create-system-admin.php "Your Name" your-email@example.com +639171234567
```

Save the temporary password printed by the command. Sign in at `http://localhost:5173/#/system-admin` and change it immediately. This account can create manager and staff accounts.

### 6. Start the app

Open two terminals in the project directory. In the first, start the API:

```bash
php -d upload_max_filesize=5M -d post_max_size=6M -S 127.0.0.1:8000 api/router.php
```

In the second, start the frontend:

```bash
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`).

## Windows setup (PowerShell)

### 1. Install project dependencies

Open PowerShell in the project directory. Run these commands if this is your first setup or dependencies are missing:

```powershell
npm install
composer install
```

### 2. Run and start the database

```powershell
Start-Service MySQL80
```
To make it automatic when windows starts (optional)

```powershell
Set-Service -Name MySQL80 -StartupType Automatic
```

### 3. Create and seed the database

PowerShell does not support `<` input redirection, so run the imports through `cmd.exe`:

```powershell
cmd /c "mysql -u root -p < database\schema.sql"
cmd /c "mysql -u root -p < database\seed.sql"
```

Open a MySQL prompt:

```powershell
mysql -u root -p
```

At the MySQL prompt, run these statements, replacing the example password with a unique one. Then type `exit`.

```sql
CREATE USER 'resort_app'@'127.0.0.1' IDENTIFIED BY 'choose-a-unique-local-password';
GRANT SELECT, INSERT, UPDATE ON resort_reservation.* TO 'resort_app'@'127.0.0.1';
GRANT DELETE ON resort_reservation.account_identifier_blocks TO 'resort_app'@'127.0.0.1';
```

### 4. Configure the app

Copy the example configuration and generate an app key:

```powershell
Copy-Item .env.example .env
php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
```

Edit `.env`. Set `RESORT_DB_PASSWORD` to the MySQL app-account password and `RESORT_APP_KEY` to the generated 64-character key.

### 5. Create the first system administrator

Run this once, replacing the example name, email, and phone number:

```powershell
php scripts/create-system-admin.php "Your Name" your-email@example.com +639171234567
```

Save the temporary password printed by the command. Sign in at `http://localhost:5173/#/system-admin` and change it immediately. This account can create manager and staff accounts.

### 6. Start the app

Open two PowerShell windows in the project directory. In the first, start the API:

```powershell
php -d upload_max_filesize=5M -d post_max_size=6M -S 127.0.0.1:8000 api/router.php
```

In the second, start the frontend:

```powershell
npm run dev
```

Open `http://localhost:5173`.
