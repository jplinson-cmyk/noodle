<?php

namespace Tests\Feature\Addons;

use App\Addons\Addons;
use App\Addons\Package;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Storage;
use ZipArchive;

/** Writes small plugins and themes into a temporary folder, so these tests need none of the real ones. */
trait MakesAddons
{
    private string $temp;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->temp = str_replace('\\', '/', sys_get_temp_dir()).'/noodle-addons-'.uniqid();
        File::ensureDirectoryExists($this->temp);
        File::put("{$this->temp}/official.json", '{}');
        config(['addons.on' => true, 'addons.folder' => "{$this->temp}/addons", 'addons.official' => "{$this->temp}/official.json"]);
        $this->beforeApplicationDestroyed(fn () => File::deleteDirectory($this->temp));
    }

    /** A new id every time, because a class that PHP has read stays in memory for all tests. */
    private function id(): string
    {
        return 'test'.strtr(substr(uniqid(), -8), '0123456789', 'ghijklmnop');
    }

    /** @return array<string, string> the files of a whole plugin: an activity type, a page, a table and a dashboard block */
    private function plugin(string $id, string $version = '1.0.0', array $manifest = [], array $files = []): array
    {
        $space = 'Addons\\'.ucfirst($id);

        return array_filter([
            'noodle.json' => json_encode([...[
                'id' => $id, 'name' => 'Sample '.$id, 'kind' => 'plugin', 'version' => $version, 'needs' => '1.0.0',
                'description' => 'Does something small.', 'author' => 'Noodle', 'licence' => 'MIT',
            ], ...$manifest]),
            'README.md' => 'About it.',
            'LICENSE.txt' => 'MIT',
            'register.php' => "<?php return [
                'activity_types' => [{$space}\\Kind::class],
                'user_menu' => [['label' => 'Sample', 'route' => '{$id}.mine', 'icon' => 'trophy', 'order' => 55, 'can' => null]],
                'blocks' => ['{$id}' => ['label' => 'Sample', 'component' => '{$id}::mine']],
                'content_tables' => ['{$id}_items' => ['activities', 'activity_id', {$space}\\Kind::class]],
            ];",
            'routes.php' => "<?php Illuminate\\Support\\Facades\\Route::livewire('mine', {$space}\\Livewire\\Mine::class)->name('mine');",
            'src/Kind.php' => "<?php namespace {$space};
                class Kind extends \\App\\Activities\\ActivityType {
                    public function key(): string { return '{$id}'; }
                    public function label(): string { return 'Sample'; }
                    public function description(): string { return 'Sample'; }
                    public function icon(): string { return 'trophy'; }
                    public function defaults(): array { return []; }
                    public function rules(): array { return []; }
                    public function settingsView(): string { return '{$id}::settings'; }
                    public function load(\\App\\Models\\Activity \$a): array { return []; }
                    public function save(\\App\\Models\\Activity \$a, array \$settings): void {}
                    public function component(): string { return '{$id}::mine'; }
                }",
            'src/Livewire/Mine.php' => "<?php namespace {$space}\\Livewire;
                class Mine extends \\Livewire\\Component { public function render() { return view('{$id}::livewire.mine'); } }",
            'views/livewire/mine.blade.php' => '<div>Hello from the sample</div>',
            'views/settings.blade.php' => '<div></div>',
            "migrations/2026_12_01_000000_{$id}_create_tables.php" => $this->migration("{$id}_items"),
            ...$files,
        ], is_string(...));
    }

    private function migration(string $table, string $also = ''): string
    {
        return "<?php
            use Illuminate\\Database\\Migrations\\Migration; use Illuminate\\Database\\Schema\\Blueprint; use Illuminate\\Support\\Facades\\Schema;
            return new class extends Migration {
                public function up(): void { Schema::create('{$table}', function (Blueprint \$table) { \$table->id(); \$table->foreignId('activity_id')->constrained('activities')->restrictOnDelete(); }); {$also} }
                public function down(): void { Schema::dropIfExists('{$table}'); }
            };";
    }

    /** @return array<string, string> */
    private function theme(string $id, string $version = '1.0.0', array $theme = []): array
    {
        $light = ['accent' => '#1761a8', 'link' => '#1761a8', 'paper' => '#f7f9fb', 'surface' => '#ffffff', 'sunk' => '#f3f6f9', 'ink' => '#1c2229', 'muted' => '#5f6b77', 'line' => '#dbe1e7'];
        $dark = ['accent' => '#1f66ad', 'link' => '#8cc0f0', 'paper' => '#161a1f', 'surface' => '#1f252b', 'sunk' => '#262d34', 'ink' => '#f1f4f7', 'muted' => '#b4bfca', 'line' => '#3b454f'];

        return ['README.md' => 'About it.', 'LICENSE.txt' => 'MIT', 'noodle.json' => json_encode([
            'id' => $id, 'name' => 'Look '.$id, 'kind' => 'theme', 'version' => $version, 'needs' => '1.0.0',
            'description' => 'Calm blue.', 'author' => 'Noodle', 'licence' => 'MIT',
            'theme' => ['light' => $light, 'dark' => $dark, 'choices' => ['topbar' => 'plain', 'corners' => 'small', 'width' => 'column', 'cards' => 'line', 'heading' => 'plain', 'font' => 'standard', 'login' => 'split'], ...$theme],
        ])];
    }

    /** @param  array<string, string>  $files  by path; put in the folder $top unless that is null */
    private function zip(array $files, ?string $top = null): string
    {
        $zip = new ZipArchive;
        $zip->open($path = "{$this->temp}/".uniqid().'.zip', ZipArchive::CREATE);

        foreach ($files as $name => $content) {
            $zip->addFromString(($top === null ? '' : $top.'/').$name, $content);
        }

        $zip->close();

        return $path;
    }

    /** Puts the sum of these files in the list of published plugins, the way dev/addons.php does. */
    private function publish(string $id, array $files): string
    {
        $package = Package::open($path = $this->zip($files, $id));
        $list = json_decode(File::get(config('addons.official')), true);
        $list[$id][$package->manifest['version']] = $package->sum();
        File::put(config('addons.official'), json_encode($list));

        return $path;
    }

    /** As if somebody unpacked it there by hand. */
    private function place(string $id, array $files, bool $on = false): void
    {
        foreach ($files as $path => $content) {
            File::ensureDirectoryExists(dirname("{$this->temp}/addons/{$id}/{$path}"));
            File::put("{$this->temp}/addons/{$id}/{$path}", $content);
        }

        $on && Addons::save($id, ['on' => true, 'version' => json_decode($files['noodle.json'])->version, 'failed' => null]);
    }

    /** What the start of a request for this address loads. The core stays as it is. */
    private function start(string $address = '/'): array
    {
        $this->app->instance('request', Request::create($address));
        $core = $this->core ??= app('noodle.modules');
        $modules = Addons::load();
        $this->app->instance('noodle.modules', [...$core, ...$modules]);
        Route::getRoutes()->refreshNameLookups();

        return $modules;
    }

    /** @var list<array<string, mixed>>|null */
    private ?array $core = null;
}
