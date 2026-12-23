<?php

namespace App\Support;

use Illuminate\Console\Scheduling\Schedule;

/** Reads what ModuleServiceProvider loaded from every app/Modules/{Name}/register.php. */
final class Modules
{
    /** @return array<int, mixed> one key of every module, merged */
    public static function get(string $key): array
    {
        return array_merge(...array_column(app('noodle.modules'), $key));
    }

    /** @return list<\Closure(Schedule): mixed> */
    public static function schedules(): array
    {
        return array_column(app('noodle.modules'), 'schedule');
    }
}
