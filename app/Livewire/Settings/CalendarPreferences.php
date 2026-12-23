<?php

namespace App\Livewire\Settings;

use App\Livewire\Calendar\CalendarSettings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Calendar preferences')]
class CalendarPreferences extends Component
{
    public string $time_format = 'default';

    public string $first_day = 'default';

    public string $max_events = '10';

    public string $lookahead = '21';

    public bool $remember = true;

    public function mount(): void
    {
        foreach (['time_format', 'first_day', 'max_events', 'lookahead', 'remember'] as $key) {
            $this->{$key} = CalendarSettings::get(Auth::user(), $key);
        }
    }

    public function save(): void
    {
        $valid = $this->validate([
            'time_format' => ['required', Rule::in(['default', '12', '24'])],
            'first_day' => ['required', Rule::in(['default', '0', '1', '2', '3', '4', '5', '6'])],
            'max_events' => ['required', 'integer', 'between:1,20'],
            'lookahead' => ['required', 'integer', 'between:1,365'],
            'remember' => ['boolean'],
        ]);

        foreach ($valid as $key => $value) {
            CalendarSettings::set(Auth::user(), $key, in_array($key, ['max_events', 'lookahead'], true) ? (int) $value : $value);
        }

        Flux::toast(variant: 'success', text: __('Saved.'));
    }

    public function render(): View
    {
        return view('livewire.settings.calendar-preferences', [
            'days' => [__('Sunday'), __('Monday'), __('Tuesday'), __('Wednesday'), __('Thursday'), __('Friday'), __('Saturday')],
        ]);
    }
}
