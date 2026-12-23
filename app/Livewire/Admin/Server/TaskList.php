<?php

namespace App\Livewire\Admin\Server;

use App\Audit\Audit;
use App\Models\ScheduledRun;
use App\Modules\AdminCourses\RunTask;
use App\Modules\AdminCourses\ScheduledTasks;
use Flux\Flux;
use Illuminate\Console\Scheduling\Event as Task;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The tasks the server runs by itself, how the last run went, and a button to run one now. */
#[Title('Scheduled tasks')]
class TaskList extends Component
{
    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function run(string $task): void
    {
        abort_unless(isset(ScheduledTasks::all()[$task]), 404);

        Audit::log('task.started', data: ['task' => $task]);
        RunTask::dispatch($task);
        Flux::toast(variant: 'success', text: __('The task runs in the background. Its result shows here.'));
    }

    public function render(): View
    {
        $last = ScheduledRun::whereIn('id', ScheduledRun::selectRaw('max(id)')->groupBy('task'))->get()->keyBy('task');

        return view('livewire.admin.server.task-list', [
            'tasks' => collect(ScheduledTasks::all())->map(fn (Task $task, string $name) => [
                'name' => $name,
                'label' => Str::ucfirst(preg_match('/^[a-z-]+$/', $name) ? str_replace('-', ' ', $name) : $name),
                'when' => ScheduledTasks::when($task),
                'next' => $task->nextRunDate(),
                'last' => $last->get($name),
            ])->sortBy('label')->values(),
            'quiet' => $last->max('started_at')?->gt(now()->subDay()) !== true,
        ])->layoutData(['wide' => true]);
    }
}
