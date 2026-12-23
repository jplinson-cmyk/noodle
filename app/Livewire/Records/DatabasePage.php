<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Models\RecordField;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What the pages of one Database activity share. */
abstract class DatabasePage extends Component
{
    #[Locked]
    public Activity $activity;

    /** Who may use this page. */
    abstract protected function allow(): void;

    /** Call it first in mount(). */
    protected function check(): void
    {
        abort_unless($this->activity->type === 'database' && $this->activity->recordSet, 404);
        Gate::authorize('view', $this->activity);
        $this->allow();
    }

    public function hydrate(): void
    {
        $this->check();
    }

    /** @return Collection<int, RecordField> */
    protected function fields(): Collection
    {
        return $this->activity->recordSet->fields;
    }

    /** @param  array<string, mixed>  $data */
    protected function page(string $view, string $title, array $data = []): View
    {
        return view("livewire.records.{$view}", ['activity' => $this->activity, 'fields' => $this->fields(), ...$data])
            ->title("{$title}: {$this->activity->title}")
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }
}
