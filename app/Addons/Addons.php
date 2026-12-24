<?php

namespace App\Addons;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Settings\Settings;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\View;
use Illuminate\Support\Str;
use Livewire\Livewire;
use Throwable;

/**
 * The plugins that are on, loaded at the start of every request. addons/state.json says which ones they are.
 * A plugin that breaks while it is loaded is switched off, so it never takes the site down.
 */
final class Addons
{
    /** These pages load no plugin, so an administrator can always log in and switch one off. */
    private const array SAFE = ['admin/addons*', 'login', 'logout', 'two-factor-challenge', 'user/confirm-password', 'up'];

    /** The plugin that is being loaded at this moment. */
    private static ?string $loading = null;

    /** @var array<string, string> id => folder of every plugin that was loaded */
    private static array $loaded = [];

    /** @return array<string, array{on: bool, version: string, failed: ?string}>|null the plugins by id; null when the list cannot be read */
    public static function state(): ?array
    {
        $file = self::path('state.json');

        if (! is_file($file)) {
            return [];
        }

        // Windows can refuse for a moment while another page saves it.
        $state = json_decode((string) rescue(fn () => retry(3, fn () => file_get_contents($file), 20), report: false), true);

        return is_array($state) ? array_filter($state, fn (mixed $plugin, string|int $id) => preg_match('/^[a-z]{3,20}$/D', (string) $id)
            && is_bool($plugin['on'] ?? null) && is_string($plugin['version'] ?? null), ARRAY_FILTER_USE_BOTH) : null;
    }

    /** @param  array{on: bool, version: string, failed: ?string}|null  $plugin  null takes it off the list */
    public static function save(string $id, ?array $plugin): void
    {
        $file = self::path('state.json');
        $part = $file.'.'.Str::random(8);
        File::ensureDirectoryExists(dirname($file));

        try {
            // A list that cannot be read starts again. The plugins on it are off then, and their files and data are still there.
            File::put($part, json_encode(array_filter(array_replace(self::state() ?? [], [$id => $plugin])), JSON_PRETTY_PRINT | JSON_FORCE_OBJECT | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR));
            // Windows refuses while another page is just reading it.
            retry(10, fn () => rename($part, $file), 50);
        } finally {
            File::delete($part);
        }
    }

    /** @return list<array<string, mixed>> what register.php of every plugin that is on returned */
    public static function load(): array
    {
        self::$loaded = $modules = [];
        $on = config('addons.on') && ! request()->is(...self::SAFE) ? array_filter(self::state() ?? [], fn (array $plugin) => $plugin['on']) : [];

        if ($on === []) {
            return [];
        }

        // For exit() and for errors that PHP cannot catch.
        register_shutdown_function(function (): void {
            if (self::$loading !== null) {
                $error = error_get_last();
                self::fail(self::$loading, ($error['type'] ?? 0) & (E_ERROR | E_CORE_ERROR | E_COMPILE_ERROR) ? $error['message'] : 'It stopped the program while it was loading.');
            }
        });

        foreach ($on as $id => $plugin) {
            self::$loading = $id;

            try {
                if (self::fits($id, $plugin['version'])) {
                    $modules[] = self::register($id, self::path($id));
                    self::$loaded[$id] = self::path($id);
                }
            } catch (Throwable $e) {
                self::fail($id, $e->getMessage(), $e);
            }

            self::$loading = null;
        }

        return $modules;
    }

    /** @return list<string> the folders of the plugins that were loaded */
    public static function folders(): array
    {
        return array_values(self::$loaded);
    }

    /**
     * Makes the classes, views and pages of a plugin known. Throws whatever is wrong with it.
     *
     * @return array<string, mixed> what its register.php returns
     */
    public static function register(string $id, string $folder): array
    {
        $space = 'Addons\\'.ucfirst($id).'\\';
        (require base_path('vendor/autoload.php'))->setPsr4($space, [$folder.'/src']);
        View::replaceNamespace($id, $folder.'/views');
        Livewire::addNamespace($id, classNamespace: $space.'Livewire', classPath: $folder.'/src/Livewire', classViewPath: $folder.'/views/livewire');

        $module = (static fn (string $file): array => require $file)($folder.'/register.php');

        // Made once here, so that a broken class shows while the plugin can still be switched off.
        array_map(fn (string $class): ActivityType => app($class), $module['activity_types'] ?? []);

        if (is_file($folder.'/routes.php') && ! app()->routesAreCached()) {
            Route::middleware(['web', 'auth', 'verified', 'active'])->prefix("addons/{$id}")->name("{$id}.")->group($folder.'/routes.php');
        }

        return $module;
    }

    /**
     * Every plugin and theme on this site, for the Add-ons page and the security checks.
     *
     * @return list<array{id: string, kind: string, name: string, description: string, author: string, version: string, on: bool, problem: ?string}>
     */
    public static function all(): array
    {
        $state = self::state() ?? [];
        $folders = array_map(fn (string $file) => basename(dirname($file)), glob(self::path('*/noodle.json')) ?: []);

        return collect([...$folders, ...array_keys($state)])->unique()->sort()->map(function (string $id) use ($state): array {
            $plugin = $state[$id] ?? null;
            $problem = null;

            try {
                $about = Package::manifest((string) @file_get_contents(self::path("{$id}/noodle.json")));
                $about['kind'] === 'theme' && Theme::check($about['theme']);
            } catch (BadAddon $e) {
                $problem = is_dir(self::path($id)) ? $e->getMessage() : __('Its files are gone from the add-ons folder. Install it again, or remove it here.');
                $about ??= ['kind' => 'plugin', 'name' => $id, 'description' => '', 'author' => '', 'version' => $plugin['version'] ?? ''];
            }

            $on = $about['kind'] === 'theme' ? Settings::get('theme') === $id : ($plugin['on'] ?? false);

            return [
                'id' => $id, 'on' => $on && $problem === null && ($about['kind'] === 'theme' || self::fits($id, $plugin['version'])),
                'problem' => $problem ?? ($about['kind'] === 'plugin' && $plugin ? self::problem($id, $plugin, $about) : null),
                ...array_intersect_key($about, array_flip(['kind', 'name', 'description', 'author', 'version'])),
            ];
        })->values()->all();
    }

    /**
     * Only the rows of this plugin: its types are its id, or start with its id and a line below.
     *
     * @template T of Model
     *
     * @param  Builder<T>  $query  of a table with a column "type"
     * @return Builder<T>
     */
    public static function rowsOf(string $id, Builder $query): Builder
    {
        // Not with "like", where a line below stands for any letter.
        $types = (clone $query)->distinct()->pluck('type')->filter(fn (string $type) => $type === $id || str_starts_with($type, $id.'_'));

        return $query->whereIn('type', $types);
    }

    /** How many activities in courses cannot be opened without this plugin. */
    public static function activities(string $id): int
    {
        return self::rowsOf($id, Activity::query())->count();
    }

    public static function path(string $name): string
    {
        return config('addons.folder').'/'.$name;
    }

    /** Whether the files are of the version that was switched on, and Noodle is new enough for them. */
    private static function fits(string $id, string $version): bool
    {
        $about = json_decode((string) @file_get_contents(self::path("{$id}/noodle.json")), true);

        return is_array($about) && ($about['version'] ?? null) === $version && version_compare(config('app.version'), $about['needs'], '>=');
    }

    /**
     * What is wrong with a plugin on the list, in words for an administrator.
     *
     * @param  array{on: bool, version: string, failed?: ?string}  $plugin
     * @param  array<string, mixed>  $about
     */
    private static function problem(string $id, array $plugin, array $about): ?string
    {
        return match (true) {
            filled($plugin['failed'] ?? null) => __('It was switched off because of an error: :reason', ['reason' => $plugin['failed']]),
            ! $plugin['on'] => null,
            version_compare(config('app.version'), $about['needs'], '<') => __('It is not used now, because it needs Noodle :version. Update Noodle first.', ['version' => $about['needs']]),
            $about['version'] !== $plugin['version'] => __('It is not used now, because its files were replaced by hand. Press Turn on to check them and start it.'),
            ! rescue(fn () => Package::open(self::path($id))->published(), false, false) => __('Its files are not the published ones any more. Install the same version again.'),
            default => null,
        };
    }

    private static function fail(string $id, string $reason, ?Throwable $e = null): void
    {
        // A log or a folder that cannot be written is no reason to stop the site.
        rescue(fn () => self::save($id, ['on' => false, 'version' => self::state()[$id]['version'] ?? '', 'failed' => Str::limit($reason, 300)]));
        rescue(fn () => Log::error("The plugin {$id} was switched off: {$reason}", array_filter(['exception' => $e])));
    }
}
