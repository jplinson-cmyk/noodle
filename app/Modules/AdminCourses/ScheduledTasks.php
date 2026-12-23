<?php

namespace App\Modules\AdminCourses;

use App\Models\ScheduledRun;
use Illuminate\Console\Events\ScheduledTaskFailed;
use Illuminate\Console\Events\ScheduledTaskFinished;
use Illuminate\Console\Events\ScheduledTaskStarting;
use Illuminate\Console\Scheduling\Event as Task;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;

/** The tasks the server runs by itself, and the only writer of scheduled_runs. */
final class ScheduledTasks
{
    /** @var array<string, int> the run in progress of each task */
    private static array $runs = [];

    public static function listen(): void
    {
        Event::listen(ScheduledTaskStarting::class, function (ScheduledTaskStarting $event): void {
            $name = self::name($event->task);
            self::$runs[$name] = ScheduledRun::create(['task' => $name, 'started_at' => now()])->id;
        });
        Event::listen(ScheduledTaskFinished::class, fn (ScheduledTaskFinished $event) => self::finish($event->task, ! $event->task->exitCode));
        Event::listen(ScheduledTaskFailed::class, fn (ScheduledTaskFailed $event) => self::finish($event->task, false, $event->exception->getMessage()));
    }

    /** @return array<string, Task> */
    public static function all(): array
    {
        Artisan::all(); // loads routes/console.php, which a web request does not

        return collect(app(Schedule::class)->events())->keyBy(self::name(...))->all();
    }

    /** The name in the code, or the command without the path of PHP. */
    public static function name(Task $task): string
    {
        $command = preg_replace('~^.*?\bartisan["\']?\s+~', '', (string) $task->command);

        return Str::limit($task->description ?: $command ?: 'task', 147);
    }

    /** When it runs, in words. The server keeps UTC. */
    public static function when(Task $task): string
    {
        $cron = $task->expression;

        return match (true) {
            $cron === '* * * * *' => __('Every minute'),
            preg_match('~^\*/(\d+) \* \* \* \*$~', $cron, $m) === 1 => __('Every :n minutes', ['n' => $m[1]]),
            preg_match('~^(\d+) \* \* \* \*$~', $cron, $m) === 1 => __('Every hour at :n minutes past', ['n' => $m[1]]),
            preg_match('~^(\d+) (\d+) \* \* \*$~', $cron, $m) === 1 => __('Every day at :time UTC', ['time' => sprintf('%02d:%02d', $m[2], $m[1])]),
            default => $cron,
        };
    }

    private static function finish(Task $task, bool $ok, ?string $output = null): void
    {
        ScheduledRun::whereKey(self::$runs[self::name($task)] ?? 0)
            ->update(['finished_at' => now(), 'ok' => $ok, 'output' => $output === null ? null : Str::limit($output, 4000)]);
    }
}
