# Resort reservation portal

Choose the setup guide for your computer: [Linux](#linux-setup) or [Windows](#windows-setup). Each guided setup creates the database, adds sample resort listings, configures the app, and creates the first system administrator.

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

In Terminal, go to the folder containing this README. For example:

```bash
cd ~/Documents/resort-reservation
```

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

Keep the Terminal window open while you use the website. Open the address shown by the command, normally [http://localhost:5173](http://localhost:5173).

Go to the system administrator sign-in page at [http://localhost:5173/#/system-admin](http://localhost:5173/#/system-admin), sign in with the email and temporary password from setup, and change the password immediately.

To stop the website, press **Ctrl+C** in the Terminal window.

## Start over later

To recreate the database and administrator from scratch, run `bash scripts/setup-local.sh` again and confirm the warning. This permanently deletes all data currently in the app database.

The setup script saves a backup of an existing `.env` file before updating its database settings. Do not share `.env`; it contains private credentials.

## If setup reports an error

- **MySQL could not start:** run `sudo systemctl start mysql`, then run `bash scripts/setup-local.sh` again.
- **Database login failed:** run the setup script again and confirm the database reset. It generates a new password and writes the matching value into `.env` automatically.
- **`php-mysql` or PDO MySQL is missing:** install it with `sudo apt install php-mysql`.
- **Node.js is older than version 18:** install the current LTS version from [nodejs.org](https://nodejs.org/).

The Linux setup script does not delete the database unless you confirm by typing `RESET`.

## Windows setup

### 1. Install the required programs

Install these programs if they are not already on your computer:

- [PHP for Windows](https://windows.php.net/download/). Use PHP 8 or newer and enable the `pdo_mysql` extension in `php.ini`.
- [MySQL Installer](https://dev.mysql.com/downloads/installer/). Install MySQL Server and remember the `root` password you set during installation.
- [Composer](https://getcomposer.org/download/).
- [Node.js LTS](https://nodejs.org/) version 18 or newer.

During installation, add PHP, MySQL, Composer, and Node.js to `PATH` when the installer offers that option. After installing, close and reopen PowerShell.

Check that the programs are available:

```powershell
php -v
node --version
composer --version
mysql --version
```

### 2. Open the project folder in PowerShell

Open **PowerShell as Administrator** so setup can start the MySQL service. Go to the folder containing this README. For example:

```powershell
cd "$HOME\Documents\resort-reservation"
```

Allow scripts for this PowerShell window only, then run the guided setup:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\setup-local.ps1
```

The script asks for the first system administrator's name, email, and phone number. It then asks you to type `RESET` before replacing the app database. MySQL will prompt for the `root` password you chose during MySQL installation; the password will not appear as you type.

The script installs the project dependencies, recreates the database and sample listings, generates matching app credentials, checks the connection, and creates the system administrator. **Save the temporary administrator password** shown at the end; it is displayed only once.

### 3. Start the website

You can close the Administrator PowerShell window. Open a regular PowerShell window in the project folder and run:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\start-local.ps1
```

Keep the window open while you use the website. Open [http://localhost:5173](http://localhost:5173), then go to [http://localhost:5173/#/system-admin](http://localhost:5173/#/system-admin). Sign in with the email and temporary password from setup and change the password immediately.

To stop the website, press **Ctrl+C** in PowerShell.

To recreate the database later, run `.\scripts\setup-local.ps1` again and confirm the warning. This permanently deletes all data currently in the app database. The script saves a backup of an existing `.env` before updating its database settings.

If PowerShell says the MySQL service cannot be started, make sure you opened PowerShell as Administrator and try setup again. If MySQL asks for a password and rejects it, enter the MySQL `root` password from installation, not your Windows password.
