<?php

namespace App\Livewire\Calendar;

use App\Models\User;
use App\Personal\Ical;
use Illuminate\Contracts\View\View;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Title;
use Livewire\Component;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Takes the calendar out as a file, or as an address that other calendar programs can follow. */
#[Title('Export calendar')]
class Export extends Component
{
    public string $events = 'all';

    public string $period = 'recent';

    public string $back = '30';

    public string $ahead = '60';

    public string $url = '';

    public function getUrl(): void
    {
        $valid = $this->validate(self::rules());
        $user = Auth::user();

        if ($user->calendar_token === null) {
            $user->forceFill(['calendar_token' => Str::random(40)])->save();
        }

        $this->url = route('calendar.feed', ['token' => $user->calendar_token, ...$valid['period'] === 'custom' ? $valid : ['events' => $valid['events'], 'period' => $valid['period']]]);
    }

    /** The old address stops working at once. */
    public function newUrl(): void
    {
        Auth::user()->forceFill(['calendar_token' => null])->save();
        $this->getUrl();
    }

    public function download(): StreamedResponse
    {
        $text = Ical::write(self::entries(Auth::user(), $this->validate(self::rules())));

        return response()->streamDownload(function () use ($text) {
            echo $text;
        }, 'calendar.ics', ['Content-Type' => 'text/calendar; charset=utf-8']);
    }

    /** Open to anyone with the secret address, because calendar programs cannot sign in. */
    public static function feed(Request $request, string $token): Response
    {
        $user = User::where('calendar_token', $token)->whereNull('suspended_at')->whereNull('erased_at')->firstOrFail();
        $options = $request->validate(self::rules());

        return response(Ical::write(self::entries($user, $options)), 200, [
            'Content-Type' => 'text/calendar; charset=utf-8',
            'Cache-Control' => 'private, no-store',
        ]);
    }

    /** @return array<string, mixed> */
    private static function rules(): array
    {
        return [
            'events' => ['required', Rule::in(['all', 'courses', 'groups', 'user'])],
            'period' => ['required', Rule::in(['recent', 'week', 'month', 'custom'])],
            'back' => ['exclude_unless:period,custom', 'required', 'integer', 'between:0,365'],
            'ahead' => ['exclude_unless:period,custom', 'required', 'integer', 'between:0,365'],
        ];
    }

    /** @return Collection<int, array<string, mixed>> */
    private static function entries(User $user, array $options): Collection
    {
        [$from, $to] = match ($options['period']) {
            'week' => [now()->startOfWeek(), now()->endOfWeek()],
            'month' => [now()->startOfMonth(), now()->endOfMonth()],
            'custom' => [now()->subDays((int) $options['back']), now()->addDays((int) $options['ahead'])],
            default => [now()->subDays(5), now()->addDays(60)],
        };

        return Entries::between($user, $from, $to, hidden: match ($options['events']) {
            'courses' => ['site', 'group', 'user'],
            'groups' => ['site', 'course', 'user'],
            'user' => ['site', 'course', 'group'],
            default => [],
        });
    }

    public function render(): View
    {
        return view('livewire.calendar.export');
    }
}
