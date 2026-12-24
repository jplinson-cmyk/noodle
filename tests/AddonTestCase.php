<?php

namespace Tests;

use App\Addons\Addons;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;

/**
 * A test of one plugin: class CertificatesTest extends AddonTestCase { protected string $addon = 'certificates'; }
 * The plugin is loaded as if it were turned on. Its tables are made inside the transaction of each test, so no other test sees them.
 */
abstract class AddonTestCase extends TestCase
{
    use RefreshDatabase;

    /** The id of the plugin, which is also the name of its folder. */
    protected string $addon;

    protected function folder(): string
    {
        return base_path("extras/plugins/{$this->addon}");
    }

    protected function afterRefreshingDatabase(): void
    {
        app('migrator')->run([$this->folder().'/migrations']);
        app()->instance('noodle.modules', [...app('noodle.modules'), Addons::register($this->addon, $this->folder())]);

        Route::getRoutes()->refreshNameLookups();
        Route::getRoutes()->refreshActionLookups();
    }
}
