<?php

namespace App\Livewire\Profile;

use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Where the person is signed in. Only works with sessions kept in the database, which is how the site is set up. */
#[Title('Browser sessions')]
class Sessions extends Component
{
    public function signOut(string $key): void
    {
        $session = $this->sessions()->firstWhere('key', $key) ?? abort(404);
        abort_if($session['current'], 422);

        DB::table('sessions')->where('id', $session['id'])->where('user_id', Auth::id())->delete();

        // Or a "remember me" cookie in that browser would sign it in again.
        Auth::user()->forceFill(['remember_token' => Str::random(60)])->save();

        Flux::toast(text: __('That browser is signed out.'));
    }

    public function render(): View
    {
        return view('livewire.profile.sessions', ['sessions' => $this->sessions()]);
    }

    /** A session id is as good as a password, so the page only gets a hash of it. */
    private function sessions(): Collection
    {
        return DB::table('sessions')->where('user_id', Auth::id())->orderByDesc('last_activity')->get()
            ->map(fn (object $row) => [
                'id' => $row->id,
                'key' => hash('sha256', $row->id),
                'current' => $row->id === session()->getId(),
                'ip' => $row->ip_address,
                'browser' => $this->browser((string) $row->user_agent),
                'at' => Date::createFromTimestamp($row->last_activity),
            ]);
    }

    private function browser(string $agent): string
    {
        $find = fn (array $names) => collect($names)->first(fn (string $label, string $mark) => str_contains($agent, $mark));

        return implode(', ', array_filter([
            $find(['Edg/' => 'Edge', 'OPR/' => 'Opera', 'Firefox/' => 'Firefox', 'Chrome/' => 'Chrome', 'Safari/' => 'Safari']),
            $find(['Windows' => 'Windows', 'Android' => 'Android', 'iPhone' => 'iPhone', 'iPad' => 'iPad', 'Mac OS' => 'macOS', 'Linux' => 'Linux']),
        ])) ?: __('Unknown browser');
    }
}
