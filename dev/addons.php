<?php

// Run before a release: php dev/addons.php
// Checks every plugin and theme in extras/ and writes the sums of the plugins to app/Addons/official.json. A site accepts
// no other plugin. Old versions stay in that list, and a version that is in it never gets another sum: raise the number
// in noodle.json after a change. For a version nobody ever got, take its line out of the list first.
// With --check nothing is written to the list, and the zips for the release are made in dist/. The release workflow does that.

use App\Addons\BadAddon;
use App\Addons\Installer;
use App\Addons\Package;
use App\Addons\Theme;
use Illuminate\Contracts\Console\Kernel;

// Laravel shows an error and then ends as if all went well. The release has to stop.
$done = false;
register_shutdown_function(function () use (&$done): void {
    $done || exit(1);
});

chdir(dirname(__DIR__));
putenv('ADDONS=false');
$_ENV['ADDONS'] = $_SERVER['ADDONS'] = 'false';
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$check = ($argv[1] ?? null) === '--check';
$list = 'app/Addons/official.json';
$official = $before = json_decode((string) file_get_contents($list), true, flags: JSON_THROW_ON_ERROR);
$packages = $wrong = [];

foreach (glob('extras/*/*', GLOB_ONLYDIR) ?: [] as $folder) {
    try {
        $package = Package::open($folder);
        ['id' => $id, 'kind' => $kind, 'version' => $version, 'needs' => $needs] = $package->manifest;
        $allowed = $kind === 'theme' ? '(noodle\.json|README\.md|LICENSE\.txt)'
            : "(noodle\\.json|register\\.php|routes\\.php|README\\.md|LICENSE\\.txt|src/.+\\.php|views/.+\\.blade\\.php|migrations/\\d{4}_\\d\\d_\\d\\d_\\d{6}_{$id}_[a-z_]+\\.php)";

        foreach ([
            'It is in the wrong folder of extras/.' => dirname($folder) === "extras/{$kind}s",
            'README.md or LICENSE.txt is missing.' => isset($package->files['README.md'], $package->files['LICENSE.txt']),
            'It needs a newer Noodle than this one.' => version_compare(config('app.version'), $needs, '>='),
            'Noodle uses its id already.' => $kind === 'theme' || ! Installer::taken($id),
            // Windows line ends would give another sum on every other computer.
            'These files have Windows line ends: '.implode(', ', array_keys($cr = preg_grep('/\r/', $package->files))) => $cr === [],
            'These files do not belong in it: '.implode(', ', $extra = preg_grep("~^{$allowed}$~D", array_keys($package->files), PREG_GREP_INVERT)) => $extra === [],
            "Version {$version} is in the list with another sum. Raise the version in noodle.json." => $kind === 'theme' || ($official[$id][$version] ?? $package->sum()) === $package->sum(),
        ] as $problem => $fine) {
            $fine || throw new BadAddon($problem);
        }

        if ($kind === 'theme') {
            Theme::check($package->manifest['theme']);
        } else {
            $official[$id][$version] = $package->sum();
        }

        isset($packages[$id]) && throw new BadAddon('Another one has the same id.');
        $packages[$id] = $package;
    } catch (BadAddon $e) {
        $wrong[] = "{$folder}: {$e->getMessage()}";
    }
}

if ($check && $wrong === [] && $official !== $before) {
    $wrong[] = "{$list} is not up to date. Run php dev/addons.php and save the change in git.";
}

if ($wrong !== []) {
    fwrite(STDERR, implode("\n", $wrong)."\n");
    exit(1);
}

if (! $check) {
    ksort($official);
    file_put_contents($list, json_encode($official, JSON_PRETTY_PRINT | JSON_FORCE_OBJECT)."\n") || exit(1);
    echo count($packages)." add-ons are right. The list of plugins is up to date.\n";
    $done = true;
    exit;
}

is_dir('dist') || mkdir('dist');
array_map('unlink', glob('dist/*') ?: []);
$sums = '';

foreach ($packages as $id => $package) {
    $name = "{$package->manifest['kind']}-{$id}-{$package->manifest['version']}.zip";
    $zip = new ZipArchive;
    $zip->open("dist/{$name}", ZipArchive::CREATE | ZipArchive::EXCL) === true || throw new RuntimeException("dist/{$name} could not be made.");

    foreach ($package->files as $path => $content) {
        $zip->addFromString("{$id}/{$path}", $content) || throw new RuntimeException("{$path} could not be added to {$name}.");
    }

    $zip->close() || throw new RuntimeException("dist/{$name} could not be written.");
    // What a site is going to do with it.
    Package::open("dist/{$name}")->sum() === $package->sum() || throw new RuntimeException("dist/{$name} is not the same as extras/.");
    $sums .= hash_file('sha256', "dist/{$name}")."  {$name}\n";
}

file_put_contents('dist/SHA256SUMS.txt', $sums) !== false || exit(1);
echo count($packages)." zips are in dist/.\n";
$done = true;
