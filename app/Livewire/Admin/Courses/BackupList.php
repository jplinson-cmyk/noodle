<?php

namespace App\Livewire\Admin\Courses;

use App\Backups\Backups;
use App\Models\Backup;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Site administration > Courses > Backups: the backups of every course. */
#[Title('Backups')]
class BackupList extends Component
{
    use WithPagination;

    #[Url(except: '')]
    public string $search = '';

    public function boot(): void
    {
        Gate::authorize('viewAny', Backup::class);
    }

    public function updatedSearch(): void
    {
        $this->resetPage();
    }

    public function delete(int $id): void
    {
        $backup = Backup::findOrFail($id);
        Gate::authorize('delete', $backup);

        Backups::delete($backup);
        Flux::toast(variant: 'success', text: __('Backup deleted.'));
    }

    public function render(): View
    {
        return view('livewire.admin.courses.backup-list', [
            'backups' => Backup::with(['course', 'creator:id,name'])
                ->when($this->search !== '', fn (Builder $query) => $query->whereHas('course', fn (Builder $course) => $course
                    ->where(fn (Builder $match) => $match->whereLike('title', "%{$this->search}%")->orWhereLike('code', "%{$this->search}%"))))
                ->latest('id')->paginate(30),
        ])->layoutData(['wide' => true]);
    }
}
