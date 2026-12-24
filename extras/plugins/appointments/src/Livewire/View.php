<?php

namespace Addons\Appointments\Livewire;

use Addons\Appointments\Bookings;
use Addons\Appointments\Models\Book;
use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use App\Groups\Groups;
use App\Livewire\Calendar\Entries;
use App\Models\Activity;
use Flux\Flux;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** What a student sees: their own appointments and the free times. The times of staff are in Times. */
class View extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    /** The time in the dialog, and its start as this student read it. */
    #[Locked]
    public ?int $chosen = null;

    #[Locked]
    public string $seen = '';

    public string $note = '';

    public function choose(int $id): void
    {
        Gate::authorize('participate', $this->activity);
        $this->resetValidation();

        $slot = Slot::free()->where('activity_id', $this->activity->id)->find($id);

        if ($slot === null) {
            Flux::toast(variant: 'warning', text: __('This time is not free any more. Choose another one.'));

            return;
        }

        $this->chosen = $slot->id;
        $this->seen = $slot->starts_at->toIso8601String();
        $this->note = '';
        Flux::modal('appointments-book')->show();
    }

    public function book(): void
    {
        Gate::authorize('participate', $this->activity);
        abort_if($this->chosen === null, 404);
        $this->validate(['note' => ['nullable', 'string', 'max:500']]);

        Bookings::book($this->activity, $this->chosen, Date::parse($this->seen), Auth::user(), $this->note);

        $this->reset('chosen', 'seen', 'note');
        Flux::modal('appointments-book')->close();
        Flux::toast(variant: 'success', text: __('Your appointment is booked.'));
        $this->refreshPage();
    }

    public function cancel(int $id): void
    {
        Gate::authorize('participate', $this->activity);

        $booking = Bookings::in($this->activity)->where('user_id', Auth::id())->with('slot')->find($id);

        // Cancelled in another window, or by staff.
        if ($booking?->slot === null) {
            abort_if(Booking::whereKey($id)->exists(), 404);
            Flux::toast(variant: 'warning', text: __('This appointment was cancelled already.'));

            return;
        }

        if (! $booking->slot->cancelUntil(Book::of($this->activity))->isFuture()) {
            Flux::toast(variant: 'danger', text: __('It is too late to cancel this yourself. Ask your teacher.'));

            return;
        }

        Bookings::remove($this->activity, $booking);
        Flux::toast(variant: 'success', text: __('Your appointment is cancelled.'));
        $this->refreshPage();
    }

    public function render(): Page
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $book = Book::of($this->activity);
        $with = ['host:id,name', ...$book->shows_names ? ['bookings' => fn ($others) => Groups::limit($others->getQuery(), $user, $this->activity)
            ->where('user_id', '!=', $user->id)->with('user:id,name')] : []];

        $learner = $user->learnsIn($this->activity->course);
        $mine = $learner ? Bookings::in($this->activity)->where('user_id', $user->id)->with(['slot' => fn ($slot) => $slot->with($with)])->get()
            ->whereNotNull('slot') // not one that was deleted while this page is made
            ->sortBy('slot.starts_at')->values() : collect();

        // Shown even without a place left to book, so that a student knows what is there before cancelling something.
        $free = $learner && $user->can('participate', $this->activity)
            ? Slot::free()->where('activity_id', $this->activity->id)->whereKeyNot($mine->pluck('appointments_slot_id')->all())
                ->with($with)->withCount('bookings')->orderBy('starts_at')->orderBy('id')->paginate(100, pageName: 'times')
            : null;

        [$past, $coming] = $mine->partition(fn (Booking $booking) => $booking->slot->ends()->isPast());

        return view('appointments::livewire.view', [
            'user' => $user,
            'book' => $book,
            'learner' => $learner,
            'coming' => $coming,
            'past' => $past,
            'free' => $free,
            'days' => $free?->getCollection()->groupBy(fn (Slot $slot) => Entries::local($slot->starts_at, $user)->toDateString()),
            'left' => max(0, $book->max_bookings - $mine->count()),
            'inDialog' => $this->chosen === null ? null : Slot::where('activity_id', $this->activity->id)->with('host:id,name')->find($this->chosen),
        ]);
    }

    /** The page around this shows whether the activity is done. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
    }
}
