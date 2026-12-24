<?php

namespace App\Addons;

use App\Activities\ActivityType;
use App\Activities\ActivityTypes;
use App\Audit\Audit;
use App\Backups\Tables;
use App\Models\Activity;
use App\Models\DashboardBlock;
use App\Personal\DashboardLayout;
use App\Settings\Settings;
use Closure;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\View;
use Illuminate\Support\Str;
use Livewire\Livewire;
use Throwable;

/**
 * Puts plugins and themes on the site, turns them on and off and takes them away.
 * Only pages that load no plugin may call it, or the old files of a plugin would be in use while the new ones are tried.
 */
final class Installer
{
    /** @return array<string, mixed> noodle.json of what was installed, with "before": the version that was here */
    public static function install(string $zip): array
    {
        return self::alone(function () use ($zip): array {
            $package = Package::open($zip);
            $about = $package->manifest;
            $id = $about['id'];
            $here = Addons::path($id);
            $entry = Addons::state()[$id] ?? null;
            $old = json_decode((string) @file_get_contents("{$here}/noodle.json"), true);
            $before = $old['version'] ?? $entry['version'] ?? null;

            if (($old['kind'] ?? ($entry ? 'plugin' : $about['kind'])) !== $about['kind']) {
                throw new BadAddon($about['kind'] === 'plugin'
                    ? __('A theme with the name ":id" is already here. Remove it first.', ['id' => $id])
                    : __('A plugin with the name ":id" is already here. Remove it first.', ['id' => $id]));
            }

            if ($before !== null && version_compare($about['version'], $before, '<')) {
                throw new BadAddon(__('This file holds version :new, but the newer version :old is already here. Nothing was changed.', ['new' => $about['version'], 'old' => $before]));
            }

            self::accept($package);
            $work = self::workFolder();
            $placed = false;

            try {
                $package->unpack($work);
                DB::transaction(function () use ($about, $id, $here, $work, &$placed): void {
                    $about['kind'] === 'plugin' && self::start($about, $work);
                    is_dir($here) && self::move($here, "{$work}-old");
                    self::move($work, $here);
                    $placed = true;
                    $about['kind'] === 'plugin' && Addons::save($id, ['on' => true, 'version' => $about['version'], 'failed' => null]);
                });
            } catch (Throwable $e) {
                $placed && self::move($here, $work);
                is_dir("{$work}-old") && self::move("{$work}-old", $here);
                $placed && $about['kind'] === 'plugin' && Addons::save($id, $entry);

                throw $e;
            } finally {
                File::deleteDirectory($work);
            }

            File::deleteDirectory("{$work}-old");
            self::log($before === null ? 'addon.installed' : 'addon.updated', $id, $about['version']);

            return $about + ['before' => $before];
        });
    }

    /** Also starts what somebody put in the add-ons folder by hand, after the same checks. */
    public static function turnOn(string $id): void
    {
        self::alone(function () use ($id): bool {
            $package = self::here($id);
            $about = $package->manifest;
            self::accept($package);

            if ($about['kind'] === 'theme') {
                Settings::change('theme', $id);
            } else {
                DB::transaction(fn () => self::start($about, Addons::path($id)));
                Addons::save($id, ['on' => true, 'version' => $about['version'], 'failed' => null]);
            }

            self::log('addon.turned_on', $id, $about['version']);

            return true;
        });
    }

    /** Settings and data stay. */
    public static function turnOff(string $id): void
    {
        self::alone(function () use ($id): bool {
            if ($entry = Addons::state()[$id] ?? null) {
                Addons::save($id, ['on' => false, 'version' => $entry['version'], 'failed' => null]);
            } elseif (Settings::get('theme') === $id) {
                Settings::change('theme', null);
            } else {
                throw new BadAddon(__('This plugin or theme is not on.'));
            }

            self::log('addon.turned_off', $id, $entry['version'] ?? null);

            return true;
        });
    }

    /** With its data: its activities go to "Deleted items", and its dashboard blocks and tables are deleted for good. */
    public static function remove(string $id, bool $withData): void
    {
        self::alone(function () use ($id, $withData): bool {
            $here = Addons::path($id);
            $entry = Addons::state()[$id] ?? null;

            if (! is_dir($here) && ! $entry) {
                throw new BadAddon(__('This plugin or theme is not here any more.'));
            }

            // Its own migrations take the tables away, and only the published ones may run.
            if ($withData && ! self::here($id)->published()) {
                throw new BadAddon(__('The files of this plugin are not the published ones any more, so its data cannot be removed with them. Install the same version again first.'));
            }

            $entry && Addons::save($id, null);
            Settings::get('theme') === $id && Settings::change('theme', null);

            try {
                $withData && DB::transaction(function () use ($id, $here): void {
                    foreach (Addons::rowsOf($id, Activity::query())->with('course')->get() as $activity) {
                        $activity->delete();
                        Audit::log('activity.deleted', $activity, $activity->course, ['title' => $activity->title]);
                    }

                    Addons::rowsOf($id, DashboardBlock::query())->delete();
                    app('migrator')->reset(["{$here}/migrations"]);
                });
            } catch (Throwable $e) {
                $entry && Addons::save($id, $entry);

                throw $e;
            }

            if (is_dir($here)) {
                self::move($here, $away = self::workFolder());
                File::deleteDirectory($away);
            }

            self::log($withData ? 'addon.removed_with_data' : 'addon.removed', $id, $entry['version'] ?? null);

            return true;
        });
    }

    /** Whether the core already uses this word, so that a plugin with this id would mix its own things up with those. */
    public static function taken(string $id): bool
    {
        return collect([...Tables::CONTENT + Tables::PEOPLE, ...Relation::morphMap(), ...ActivityTypes::all(), ...DashboardLayout::types()])
            ->contains(fn (mixed $what, string $name) => $name === $id || str_starts_with($name, $id.'_'));
    }

    private static function here(string $id): Package
    {
        return is_dir(Addons::path($id)) ? Package::open(Addons::path($id))
            : throw new BadAddon(__('Its files are gone from the add-ons folder. Install it again first.'));
    }

    private static function accept(Package $package): void
    {
        $about = $package->manifest;

        if (version_compare(config('app.version'), $about['needs'], '<')) {
            throw new BadAddon(__(':name needs Noodle :needs or newer, and this site has :version. Update Noodle first.', ['name' => $about['name'], 'needs' => $about['needs'], 'version' => config('app.version')]));
        }

        if ($about['kind'] === 'theme') {
            Theme::check($about['theme']);
        } elseif (! $package->published()) {
            throw new BadAddon(__('This is not a plugin published with Noodle. If it is newer than your Noodle, update Noodle first.'));
        }
    }

    /**
     * Loads a plugin for the first time and makes its tables, inside a transaction of the caller.
     * What is wrong with it shows here, and not later on a page.
     *
     * @param  array<string, mixed>  $about
     */
    private static function start(array $about, string $folder): void
    {
        $id = $about['id'];
        // The saved list of pages is from before this plugin. It is deleted at the end.
        app()->instance('routes.cached', false);

        $module = Addons::register($id, $folder);
        Route::getRoutes()->refreshNameLookups();
        $before = array_column(Schema::getTables(), 'name');
        app('migrator')->run(["{$folder}/migrations"]);

        if ($wrong = self::wrongNames($id, $module, $before, array_column(Schema::getTables(), 'name'))) {
            throw new BadAddon(__(':name was not made the way Noodle expects, so nothing was changed. Wrong or missing: :names', ['name' => $about['name'], 'names' => implode(', ', $wrong)]));
        }
    }

    /**
     * @param  array<string, mixed>  $module  what register.php returned
     * @param  list<string>  $before  the tables without this plugin
     * @param  list<string>  $after
     * @return list<string> names that are not the plugin's own, and parts that are not there
     */
    private static function wrongNames(string $id, array $module, array $before, array $after): array
    {
        $types = array_map(fn (string $class): ActivityType => app($class), $module['activity_types'] ?? []);
        $blocks = $module['blocks'] ?? [];
        $tables = array_keys(($module['content_tables'] ?? []) + ($module['people_tables'] ?? []));
        $names = [...array_map(fn (ActivityType $type) => $type->key(), $types), ...array_keys($blocks), ...$tables, ...array_diff($after, $before)];
        $pages = array_column([...$module['user_menu'] ?? [], ...$module['course_nav'] ?? [], ...$module['course_reports'] ?? [], ...$module['admin'] ?? []], 'route');
        $components = [...array_map(fn (ActivityType $type) => $type->component(), $types), ...array_column($blocks, 'component')];
        $views = [...array_map(fn (ActivityType $type) => $type->settingsView(), $types), ...array_column($module['section_list'] ?? [], 'view')];

        return array_values(array_unique([
            ...self::taken($id) ? [$id] : [],
            ...array_filter($names, fn (string $name) => strlen($name) > 40 || ! preg_match("/^{$id}(_[a-z_]+)?$/D", $name)),
            ...array_filter(array_column($module['notification_types'] ?? [], 'key'), fn (string $key) => ! str_starts_with($key, $id.'.')),
            ...array_filter($pages, fn (string $page) => ! str_starts_with($page, $id.'.') || ! Route::has($page)),
            ...array_filter($components, fn (string $component) => ! Livewire::exists($component)),
            ...array_filter($views, fn (string $view) => ! View::exists($view)),
            ...array_diff($tables, $after),
        ]));
    }

    /**
     * One change at a time, on the whole site. Afterwards nothing old stays in use.
     *
     * @template T
     *
     * @param  Closure(): T  $change  never gives false
     * @return T
     */
    private static function alone(Closure $change): mixed
    {
        try {
            $done = Cache::lock('addons', 300)->get(function () use ($change): mixed {
                // What a run that was cut off left behind.
                foreach (File::directories(dirname(self::workFolder())) as $left) {
                    File::lastModified($left) < now()->subDay()->timestamp && File::deleteDirectory($left);
                }

                return $change();
            });
        } catch (BadAddon $e) {
            throw $e;
        } catch (Throwable $e) {
            report($e);

            throw new BadAddon(__('This did not work, so nothing was changed. The log of the server has the reason.'), previous: $e);
        }

        if ($done === false) {
            throw new BadAddon(__('Somebody else is changing the plugins and themes right now. Wait a few minutes, then try again.'));
        }

        Artisan::call('route:clear');
        function_exists('opcache_reset') && @opcache_reset();
        Artisan::call('queue:restart');

        return $done;
    }

    /** A new name outside the add-ons folder, so that nothing half finished is ever loaded. */
    private static function workFolder(): string
    {
        File::ensureDirectoryExists($all = Storage::disk('local')->path('addon-uploads'));

        return $all.'/'.Str::random(20);
    }

    /** Windows refuses while another page, or a virus scanner, is just reading a file in it. */
    private static function move(string $from, string $to): void
    {
        File::ensureDirectoryExists(dirname($to));

        try {
            retry(20, fn () => rename($from, $to), 100);
        } catch (Throwable $e) {
            report($e);

            throw new BadAddon(__('The files could not be moved, because another program is using them or the add-ons folder cannot be changed. Wait a minute, then try again.'), previous: $e);
        }
    }

    private static function log(string $name, string $id, ?string $version): void
    {
        Audit::log($name, data: array_filter(['id' => $id, 'version' => $version]));
    }
}
