<?php

// Run by start-noodle.cmd. Builds the database once: again from database.dump in a folder that was unpacked from
// a backup, or empty and with a first administrator in a new folder, which has no .env yet.
// It works in a folder of its own and renames it at the end, so a start that was cut off is simply tried again.
// An existing database is never changed.

chdir(dirname(__DIR__));
$bin = (getenv('ProgramFiles') ?: 'C:/Program Files').'/PostgreSQL/16/bin/';
$data = getcwd().'/storage/postgres';
$work = $data.'-unfinished';

$new = ! is_file('database.dump');

// No dump but a .env: an ordinary start. If its database is missing, starting an empty one would hide the loss.
if ($new && is_file('.env')) {
    exit(0);
}

$dump = $new ? 'new' : hash_file('sha256', 'database.dump');

if (is_dir($data)) {
    if (! $new && @file_get_contents($data.'/restored-from') === $dump) {
        exit(0);
    }

    exit(stop($new ? 'This folder holds a database, but the settings file .env is missing. Put .env back from a backup.'
        : 'This folder already holds a Noodle with its own database. Unpack the backup in a new, empty folder.'));
}

// Kept open until the end. The name ends in .log, so it stays out of the backups.
$lock = fopen('storage/logs/restore.log', 'c');

if (! flock($lock, LOCK_EX | LOCK_NB)) {
    exit(stop('Another window is already building the database. Wait for that one.'));
}

function stop(string $message): int
{
    echo "\n{$message}\n";

    return 1;
}

function run(array $command, string $input = '', ?string $password = null): string
{
    $log = tmpfile();
    // To a file and not a pipe: the database server keeps it open, and reading a pipe would then never end.
    $process = proc_open($command, [['pipe', 'r'], $log, $log], $pipes, null, ['PGPASSWORD' => (string) $password] + getenv());
    fwrite($pipes[0], $input);
    fclose($pipes[0]);

    $status = proc_close($process);
    rewind($log);
    $output = trim((string) stream_get_contents($log));

    return $status === 0 ? $output : throw new RuntimeException(basename($command[0]).': '.$output);
}

/** The settings of a new site: the example file with its own key and password, and no error details for visitors. */
function newSettings(): string
{
    $settings = (string) file_get_contents('.env.example');

    foreach ([
        'APP_ENV' => 'production', 'APP_DEBUG' => 'false', 'LOG_LEVEL' => 'warning',
        'APP_KEY' => 'base64:'.base64_encode(random_bytes(32)), 'DB_PASSWORD' => bin2hex(random_bytes(24)),
    ] as $name => $value) {
        $settings = preg_replace("/^{$name}=.*$/m", "{$name}={$value}", $settings, 1, $count);
        $count === 1 || throw new RuntimeException("{$name} is missing in the file .env.example.");
    }

    return $settings;
}

function ask(string $question): string
{
    echo $question;
    $answer = fgets(STDIN);
    $answer !== false || throw new RuntimeException('Nobody answered.');

    return trim((string) sapi_windows_cp_conv(sapi_windows_cp_get('oem'), 65001, $answer));
}

/** Asks until the administrator exists. The link to choose a password is kept for start-noodle.cmd, which opens it. */
function firstAdministrator(): void
{
    echo "\nWho is the administrator of this site?\n";

    while (true) {
        try {
            $output = run([PHP_BINARY, 'artisan', 'noodle:admin', '--env=new', '--no-ansi', '--', ask('Your full name: '), ask('Your email address: ')]);
        } catch (RuntimeException $e) {
            feof(STDIN) && throw $e;
            echo "\n".preg_replace('/^php\S*: /', '', $e->getMessage())."\n\n";

            continue;
        }

        echo "\n{$output}\n\n";
        preg_match('~https?://\S+~', $output, $link) && file_put_contents('storage/logs/first-link.log', $link[0]);

        return;
    }
}

function remove(string $folder): void
{
    if (is_dir($folder)) {
        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($folder, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST) as $file) {
            $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
        }

        rmdir($folder);
    }
}

$settings = $new ? newSettings() : (string) file_get_contents('.env');
preg_match_all('/^(DB_PORT|DB_DATABASE|DB_USERNAME|DB_PASSWORD)="?([^"\r\n]*)"?\s*$/m', $settings, $found);
$env = array_combine($found[1], $found[2]);
$port = (string) (int) ($env['DB_PORT'] ?? 0);
$started = false;

echo $new ? "Making the database. This takes about a minute.\n" : "Building the database again from the backup. This takes about a minute.\n";

try {
    foreach (['DB_DATABASE', 'DB_USERNAME'] as $name) {
        preg_match('/^\w+$/', $env[$name] ?? '') || throw new RuntimeException("{$name} is missing in the file .env.");
    }

    is_file($bin.'initdb.exe') || throw new RuntimeException('PostgreSQL 16 is not installed on this PC.');

    if (@fsockopen('127.0.0.1', (int) $port, timeout: 2)) {
        exit(stop('Another copy of Noodle is still running. Restart the PC, then open only this one.'));
    }

    remove($work);
    $admin = bin2hex(random_bytes(24));
    $file = tempnam(sys_get_temp_dir(), 'pg');
    file_put_contents($file, $admin);

    try {
        run([$bin.'initdb.exe', '-D', $work, '-U', 'postgres', '-E', 'UTF8', '--locale=C', '--locale-provider=icu', '--icu-locale=en-US', '-A', 'scram-sha-256', "--pwfile={$file}"]);
    } finally {
        unlink($file);
    }

    file_put_contents($work.'/postgresql.conf', "\n# Noodle: only this PC can connect.\nlisten_addresses = 'localhost'\nport = {$port}\n# Names and password hashes in a failed query stay out of the log.\nlog_error_verbosity = terse\n", FILE_APPEND);
    run([$bin.'pg_ctl.exe', 'start', '-w', '-D', $work, '-l', getcwd().'/storage/logs/postgres.log']);
    $started = true;
    $password = str_replace("'", "''", $env['DB_PASSWORD'] ?? '');
    run([$bin.'psql.exe', '-h', '127.0.0.1', '-p', $port, '-U', 'postgres', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'],
        "create role {$env['DB_USERNAME']} login password '{$password}';\ncreate database {$env['DB_DATABASE']} owner {$env['DB_USERNAME']};\nrevoke all on database {$env['DB_DATABASE']} from public;\n", $admin);

    if ($new) {
        // Laravel reads .env.new because of --env=new.
        file_put_contents('.env.new', $settings) || throw new RuntimeException('The file .env.new could not be written.');
        run([PHP_BINARY, 'artisan', 'migrate', '--force', '--env=new', '--no-ansi']);
        firstAdministrator();
    } else {
        run([$bin.'pg_restore.exe', '-w', '-h', '127.0.0.1', '-p', $port, '-U', $env['DB_USERNAME'], '-d', $env['DB_DATABASE'], '--no-owner', '--single-transaction', '--exit-on-error', 'database.dump'], '', $env['DB_PASSWORD'] ?? '');
        // A device that was logged out after this backup must not come back in through "Keep me logged in".
        run([$bin.'psql.exe', '-w', '-h', '127.0.0.1', '-p', $port, '-U', $env['DB_USERNAME'], '-d', $env['DB_DATABASE'], '-q', '-c', 'update users set remember_token = null'], '', $env['DB_PASSWORD'] ?? '');
        // Its own backups go to their own folder. Otherwise a copy opened to look something up would count as today's backup of the real site.
        $settings = preg_replace('~^(BACKUP_FOLDER="?[^"\r\n]+?)(/restored-[\d-]+)?("?[ \t]*\r?)$~m', '${1}/restored-'.date('Y-m-d-His').'${3}', $settings);
        file_put_contents('.env.new', $settings) || throw new RuntimeException('The file .env.new could not be written.');
    }

    run([$bin.'pg_ctl.exe', 'stop', '-w', '-m', 'fast', '-D', $work]);
    $started = false;
    file_put_contents($work.'/restored-from', $dump);
    rename('.env.new', '.env') || throw new RuntimeException('The file .env could not be written.');

    // Without its database this .env would look like an ordinary site that lost its data.
    if (! rename($work, $data)) {
        $new && unlink('.env');
        throw new RuntimeException('The new database folder could not be renamed.');
    }

    echo "Done.\n";
} catch (Throwable $e) {
    if ($started) {
        exec('"'.$bin.'pg_ctl.exe" stop -w -m immediate -D "'.$work.'"');
    }

    echo $new ? "\nNoodle could not be set up. Solve this, then start it again:\n" : "\nThe database could not be built again. Nothing was lost: the backup is still whole.\n", $e->getMessage()."\n";
    exit(1);
}
