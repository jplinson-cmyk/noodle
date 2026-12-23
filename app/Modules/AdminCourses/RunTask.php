<?php

namespace App\Modules\AdminCourses;

use Illuminate\Console\Events\ScheduledTaskFailed;
use Illuminate\Console\Events\ScheduledTaskFinished;
use Illuminate\Console\Events\ScheduledTaskStarting;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use RuntimeException;
use Throwable;

/** Runs one scheduled task now, with the events the scheduler sends, so the run is recorded in the same way. */
class RunTask implements ShouldQueue
{
    use Queueable;

    public int $timeout = 1800;

    public int $tries = 1;

    public function __construct(public string $task) {}

    public function handle(): void
    {
        $task = ScheduledTasks::all()[$this->task] ?? null;

        if ($task === null) {
            return; // removed since the button was pressed
        }

        $start = microtime(true);
        $took = fn () => round(microtime(true) - $start, 2);
        event(new ScheduledTaskStarting($task));

        try {
            $task->run(app());

            if ($task->skippedBecauseOverlapping) {
                throw new RuntimeException(__('Not done: it is already running, or it was cut off less than an hour ago. Try again later.'));
            }

            event(new ScheduledTaskFinished($task, $took()));

            if ($task->exitCode) {
                throw new RuntimeException("Scheduled task [{$this->task}] ended with exit code {$task->exitCode}.");
            }
        } catch (Throwable $e) {
            event(new ScheduledTaskFailed($task, $e, $took()));
            report($e);
        }
    }
}
