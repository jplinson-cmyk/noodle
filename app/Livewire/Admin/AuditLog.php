<?php

namespace App\Livewire\Admin;

use App\Audit\Events;
use App\Models\AuditEvent;
use App\People\CourseLog;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Logs')]
class AuditLog extends Component
{
    use WithPagination;

    #[Url(except: '')]
    public string $person = '';

    #[Url(except: '')]
    public string $course = '';

    #[Url(except: '')]
    public string $event = '';

    #[Url(except: '')]
    public string $from = '';

    #[Url(except: '')]
    public string $to = '';

    public function boot(): void
    {
        Gate::authorize('view-audit-log');
    }

    public function updated(): void
    {
        $this->resetPage();
    }

    public function clear(): void
    {
        $this->reset(Events::FILTERS);
        $this->resetPage();
    }

    public function render(): View
    {
        $filters = $this->only(Events::FILTERS);
        $events = Events::matching($filters)->latest('created_at')->latest('id')->paginate(50);

        return view('livewire.admin.audit-log', [
            'events' => $events,
            'about' => CourseLog::about($events->getCollection()),
            'names' => AuditEvent::query()->distinct()->orderBy('name')->pluck('name'),
            'filters' => array_filter($filters, fn (string $value) => $value !== ''),
        ])->layoutData(['wide' => true]);
    }
}
