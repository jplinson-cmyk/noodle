<?php

namespace App\Livewire\Admin;

use App\Accounts\Cohorts;
use App\Accounts\ExportPeople;
use App\Accounts\PasswordLink;
use App\Audit\Audit;
use App\Enums\SiteRole;
use App\Models\Cohort;
use App\Models\User;
use App\Notifications\Accounts\SiteMessage;
use App\People\Accounts;
use App\People\Download;
use Closure;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

#[Title('Users')]
class UserList extends Component
{
    use WithPagination;

    private const PER_PAGE = 30;

    private const SORTS = ['name', 'email', 'last_access_at', 'created_at'];

    #[Url(as: 'q', except: '')]
    public string $search = '';

    /** '', active, suspended or invited */
    #[Url(except: '')]
    public string $status = '';

    #[Url(except: '')]
    public string $role = '';

    #[Url(except: '')]
    public string $cohort = '';

    /** '', never, or a number of days without a visit */
    #[Url(except: '')]
    public string $away = '';

    #[Url(except: 'name')]
    public string $sort = 'name';

    #[Url(except: false)]
    public bool $descending = false;

    /** @var array<int, string> ids of ticked people */
    public array $selected = [];

    /** The one person whose row asked to be deleted, kept apart from the ticks. */
    #[Locked]
    public ?int $erasing = null;

    public string $toCohort = '';

    public string $subject = '';

    public string $text = '';

    public function boot(): void
    {
        Gate::authorize('viewAny', User::class);
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['search', 'status', 'role', 'cohort', 'away'], true)) {
            $this->resetPage();
            $this->selected = [];
        }
    }

    public function sortBy(string $column): void
    {
        $this->descending = $this->sort === $column && ! $this->descending;
        $this->sort = $column;
        $this->resetPage();
    }

    public function clearFilters(): void
    {
        $this->reset('search', 'status', 'role', 'cohort', 'away', 'selected');
        $this->resetPage();
    }

    public function selectPage(): void
    {
        $this->selected = $this->strings($this->query()->paginate(self::PER_PAGE)->pluck('id'));
    }

    public function selectAll(): void
    {
        $this->selected = $this->strings($this->query()->toBase()->pluck('users.id'));
    }

    public function selectNone(): void
    {
        $this->selected = [];
    }

    // One person, from the menu in their row.

    public function suspend(int $id): void
    {
        $person = $this->person($id, 'suspend');
        Accounts::suspend($person);
        Flux::toast(variant: 'success', text: __('Account suspended.'));
    }

    public function reinstate(int $id): void
    {
        Accounts::reinstate($this->person($id, 'suspend'));
        Flux::toast(variant: 'success', text: __('Account active again.'));
    }

    public function sendPasswordLink(int $id): void
    {
        $person = $this->person($id, 'resetSignIn');
        abort_if($person->suspended_at !== null, 403);

        PasswordLink::send($person);
        Flux::toast(variant: 'success', text: __('Link sent to :email.', ['email' => $person->email]));
    }

    public function askErase(int $id): void
    {
        $this->erasing = $this->person($id, 'erase')->id;
        Flux::modal('erase-person')->show();
    }

    public function erasePerson(): void
    {
        $person = $this->person((int) $this->erasing, 'erase');
        Accounts::erase($person);

        $this->selected = array_values(array_diff($this->selected, [(string) $person->id]));
        $this->erasing = null;
        Flux::modal('erase-person')->close();
        Flux::toast(variant: 'success', text: __('Account deleted.'));
    }

    // Everyone who is ticked.

    public function suspendSelected(): void
    {
        $this->forEachSelected('suspend', 'users.suspended', fn (User $person) => $person->suspended_at ?: Accounts::suspend($person),
            '{1} :count account suspended.|[0,*] :count accounts suspended.');
    }

    public function reinstateSelected(): void
    {
        $this->forEachSelected('suspend', 'users.reinstated', fn (User $person) => $person->suspended_at && Accounts::reinstate($person),
            '{1} :count account active again.|[0,*] :count accounts active again.');
    }

    public function forcePasswordChange(): void
    {
        $this->forEachSelected('resetSignIn', 'users.password_change_forced',
            fn (User $person) => $person->forceFill(['must_change_password' => true])->save(),
            '{1} :count person chooses a new password when they next open the site.|[0,*] :count people choose a new password when they next open the site.');
    }

    public function eraseSelected(): void
    {
        $this->forEachSelected('erase', 'users.erased', fn (User $person) => Accounts::erase($person), '{1} :count account deleted.|[0,*] :count accounts deleted.');
    }

    public function addToCohort(): void
    {
        $cohort = Cohort::findOrFail((int) $this->toCohort);
        Gate::authorize('update', $cohort);

        $added = Cohorts::add($cohort, $this->chosen()->modelKeys());
        $this->finish(trans_choice('{1} :count person added to :cohort.|[0,*] :count people added to :cohort.', $added, ['cohort' => $cohort->name]));
    }

    public function sendMessage(): void
    {
        $input = $this->validate([
            'subject' => ['required', 'string', 'max:150'],
            'text' => ['required', 'string', 'max:5000'],
        ], attributes: ['text' => __('message')]);

        $people = $this->chosen()->whereNull('suspended_at');
        Notification::send($people, new SiteMessage($input['subject'], $input['text']));
        Audit::log('users.messaged', data: ['count' => $people->count(), 'subject' => $input['subject']]);

        $this->reset('subject', 'text');
        $this->finish(trans_choice('{1} Message sent to :count person.|[0,*] Message sent to :count people.', $people->count()));
    }

    public function download(ExportPeople $export): StreamedResponse
    {
        $people = $this->chosen();
        Download::start('users.downloaded', data: ['count' => $people->count()]);

        return $export($people);
    }

    public function render(): View
    {
        return view('livewire.admin.user-list', [
            'users' => $this->query()->with('cohorts:id,name')->paginate(self::PER_PAGE),
            'cohorts' => Cohort::orderBy('name')->get(['id', 'name']),
            'erasingName' => $this->erasing ? User::whereKey($this->erasing)->value('name') : '',
            'filtered' => $this->search !== '' || $this->status !== '' || $this->role !== '' || $this->cohort !== '' || $this->away !== '',
        ])->layoutData(['wide' => true]);
    }

    /** @return Builder<User> */
    private function query(): Builder
    {
        $like = '%'.trim($this->search).'%';
        $sort = in_array($this->sort, self::SORTS, true) ? $this->sort : 'name';

        return User::query()
            ->whereNull('erased_at')
            ->where(fn ($q) => $q->whereLike('name', $like)->orWhereLike('email', $like))
            ->when($this->status === 'active', fn ($q) => $q->whereNull('suspended_at')->whereNotNull('email_verified_at'))
            ->when($this->status === 'suspended', fn ($q) => $q->whereNotNull('suspended_at'))
            ->when($this->status === 'invited', fn ($q) => $q->whereNull('suspended_at')->whereNull('email_verified_at'))
            ->when(SiteRole::tryFrom($this->role), fn ($q, SiteRole $role) => $q->where('site_role', $role))
            ->when((int) $this->cohort > 0, fn ($q) => $q->whereHas('cohorts', fn ($q) => $q->whereKey((int) $this->cohort)))
            ->when($this->away === 'never', fn ($q) => $q->whereNull('last_access_at'))
            ->when((int) $this->away > 0, fn ($q) => $q->where('last_access_at', '<', now()->subDays(min(3650, (int) $this->away))))
            // Databases disagree on where empty dates go, so they always come last.
            ->when($sort === 'last_access_at', fn ($q) => $q->orderByRaw('case when last_access_at is null then 1 else 0 end'))
            ->orderBy($sort, $this->descending ? 'desc' : 'asc')
            ->orderBy('id');
    }

    private function person(int $id, string $ability): User
    {
        $this->resetErrorBag();
        $person = User::whereNull('erased_at')->findOrFail($id);
        Gate::authorize($ability, $person);

        return $person;
    }

    /** @return \Illuminate\Database\Eloquent\Collection<int, User> read again from the database, because the ids come from the browser */
    private function chosen(): \Illuminate\Database\Eloquent\Collection
    {
        $this->resetErrorBag();
        $people = User::whereNull('erased_at')->whereKey(array_map(intval(...), $this->selected))->get();

        if ($people->isEmpty()) {
            throw ValidationException::withMessages(['selected' => __('Tick at least one person first.')]);
        }

        return $people;
    }

    /** People this admin may not change, such as themselves, are left alone and counted. $done has a form for one and for many. */
    private function forEachSelected(string $ability, string $event, Closure $do, string $done): void
    {
        abort_unless(auth()->user()->isAdmin(), 403);

        $people = $this->chosen();
        $changed = DB::transaction(function () use ($people, $ability, $event, $do) {
            $changed = $people->filter(function (User $person) use ($ability, $do) {
                if (Gate::denies($ability, $person)) {
                    return false;
                }

                $do($person);

                return true;
            })->count();
            Audit::log($event, data: ['count' => $changed]);

            return $changed;
        });

        $skipped = $people->count() - $changed;
        $this->finish(trans_choice($done, $changed).($skipped ? ' '.__(':count left out: you cannot do this to yourself or the last administrator.', ['count' => $skipped]) : ''));
    }

    private function finish(string $message): void
    {
        $this->reset('selected', 'toCohort');
        Flux::modals()->close();
        Flux::toast(variant: 'success', text: $message);
    }

    /**
     * @param  Collection<int, int>  $ids
     * @return list<string>
     */
    private function strings(Collection $ids): array
    {
        return $ids->map(strval(...))->values()->all();
    }
}
