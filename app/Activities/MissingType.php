<?php

namespace App\Activities;

use App\Models\Activity;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Stands in for the type of an activity whose add-on is turned off or gone. The activity keeps its place, and nothing of it changes. */
class MissingType extends ActivityType
{
    public function __construct(private string $type) {}

    public function key(): string
    {
        return $this->type;
    }

    /** The types of an add-on start with its id. */
    public function addon(): string
    {
        return Str::before($this->type, '_');
    }

    public function label(): string
    {
        return __('Unavailable activity');
    }

    public function description(): string
    {
        return __('This activity is not available at the moment.');
    }

    public function icon(): string
    {
        return 'puzzle-piece';
    }

    public function defaults(): array
    {
        return [];
    }

    public function rules(): array
    {
        return [];
    }

    /** Never shown: there is no form for a missing type, and the activity page says what is going on instead of showing a component. */
    public function settingsView(): string
    {
        return '';
    }

    public function component(): string
    {
        return '';
    }

    public function load(Activity $a): array
    {
        return [];
    }

    public function save(Activity $a, array $settings): void {}

    /** A copy without its settings would do something else as soon as the add-on is back. */
    public function duplicate(Activity $from, Activity $to): void
    {
        throw ValidationException::withMessages(['type' => __(':title cannot be copied, because it is not available at the moment.', ['title' => $from->title])]);
    }

    public function submitters(Activity $a): array
    {
        return [];
    }
}
