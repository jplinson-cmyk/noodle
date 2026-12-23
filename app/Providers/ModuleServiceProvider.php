<?php

namespace App\Providers;

use App\Support\Modules;
use Illuminate\Auth\Middleware\EnsureEmailIsVerified;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;
use Livewire\Livewire;

/** Loads every module from routes/modules/*.php and app/Modules/{Name}/register.php. */
class ModuleServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // At boot, not on first use, because a module may also listen to model events there.
        $this->app->instance('noodle.modules', array_map(
            fn (string $file): array => require $file,
            glob(app_path('Modules/*/register.php')) ?: [],
        ));

        // Ids are numbers, so /courses/create is never read as a course whatever order the files load in.
        Route::patterns(array_fill_keys(
            ['course', 'section', 'activity', 'user', 'discussion', 'submission', 'attempt', 'file'],
            '[0-9]{1,18}',
        ));

        if (! $this->app->routesAreCached()) {
            foreach (glob(base_path('routes/modules/*.php')) ?: [] as $file) {
                Route::middleware(['web', 'auth', 'verified', 'active'])->group($file);
            }

            // whereNumber() takes any number of digits, and PostgreSQL stops with an error at more than an id can have.
            foreach (Route::getRoutes() as $route) {
                $route->wheres = str_replace('[0-9]+', '[0-9]{1,18}', $route->wheres);
            }
        }

        // Livewire re-runs sign-in checks on every action, but not this one unless told to.
        Livewire::addPersistentMiddleware([EnsureEmailIsVerified::class]);

        $this->callAfterResolving(Schedule::class, function (Schedule $schedule): void {
            foreach (Modules::schedules() as $register) {
                $register($schedule);
            }
        });
    }
}
