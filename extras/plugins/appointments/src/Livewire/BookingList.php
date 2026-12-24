<?php

namespace Addons\Appointments\Livewire;

use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use Addons\Appointments\Slots;
use App\Groups\PicksGroup;
use App\Livewire\Calendar\Entries;
use App\Models\Activity;
use App\People\Download;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Who booked what, and who was there. */
class BookingList extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    /** Days before today instead of today and later. */
    #[Url(except: false)]
    public bool $earlier = false;

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'appointments', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function updatedEarlier(): void
    {
        $this->resetPage();
    }

    /** @param  string  $attended  1 was here, 0 did not come, empty for not noted */
    public function mark(int $id, string $attended): void
    {
        abort_unless(in_array($attended, ['', '0', '1'], true), 422);

        $booking = $this->bookings()->findOrFail($id);
        abort_if($booking->slot->starts_at->isFuture(), 422);

        $booking->update(['attended' => $attended === '' ? null : $attended === '1']);
        Flux::toast(variant: 'success', text: __('Saved.'));
    }

    public function remove(int $id): void
    {
        Slots::removeBooking($this->bookings()->find($id) ?? (Booking::whereKey($id)->exists() ? abort(404) : throw Slots::gone()));
        Flux::toast(variant: 'success', text: __('Booking removed. The student gets a message.'));
    }

    public function downloadTable(string $format): StreamedResponse
    {
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);

        $rows = $this->inOrder($this->bookings())->lazy(500)->whereNotNull('slot')->map(fn (Booking $booking) => [
            (string) LocalTime::display($booking->slot->starts_at),
            $booking->slot->minutes,
            $booking->slot->host->name,
            (string) $booking->slot->place,
            $booking->user->name,
            $booking->user->email,
            (string) $booking->note,
            match ($booking->attended) {
                true => __('Was here'), false => __('Did not come'), null => '-'
            },
        ]);

        Download::start('appointments.bookings.downloaded', $this->activity, $this->activity->course);

        return Download::table($format, $this->activity->title.' '.__('Bookings'), [
            __('Time'), __('Minutes'), __('With'), __('Where'), __('Student'), __('Email address'), __('Note'), __('Was here'),
        ], $rows);
    }

    public function render(): View
    {
        $user = Auth::user();
        $rows = $this->inOrder($this->bookings()->whereIn('appointments_slot_id',
            Slot::where('starts_at', $this->earlier ? '<' : '>=', $this->today())->select('id')), $this->earlier ? 'desc' : 'asc')->paginate(50);
        $rows->setCollection($rows->getCollection()->whereNotNull('slot')); // not one that was deleted while this page is made

        return view('appointments::livewire.booking-list', [
            'rows' => $rows,
            'any' => $rows->isNotEmpty() || $this->bookings()->exists(),
            'teacher' => $user->canTeach($this->activity->course),
        ])->title(__('Bookings: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return Builder<Booking> an assistant reads their own times and their own groups */
    private function bookings(): Builder
    {
        return $this->limitToGroup(
            Booking::whereIn('appointments_slot_id', Slot::of($this->activity, Auth::user())->select('id')), $this->activity,
        )->with(['user', 'slot.host:id,name']);
    }

    /**
     * @param  Builder<Booking>  $query
     * @return Builder<Booking>
     */
    private function inOrder(Builder $query, string $direction = 'asc'): Builder
    {
        return $query->orderBy(Slot::select('starts_at')->whereColumn('appointments_slots.id', 'appointments_bookings.appointments_slot_id'), $direction)
            ->orderBy('appointments_slot_id')->orderBy('id');
    }

    private function today(): CarbonInterface
    {
        return LocalTime::toUtc(Entries::local(now(), Auth::user())->toDateString());
    }
}
