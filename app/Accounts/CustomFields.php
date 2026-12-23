<?php

namespace App\Accounts;

use App\Models\ProfileField;
use App\Models\User;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Validation\Rule;

/** The extra profile fields of this site and people's answers. Forms keep the answers in an array keyed by shortname. */
final class CustomFields
{
    /** @return Collection<int, ProfileField> every field, for site staff */
    public static function all(): Collection
    {
        return ProfileField::orderBy('position')->orderBy('id')->get();
    }

    /** @return Collection<int, ProfileField> fields people see in their own settings; locked ones only to read */
    public static function own(): Collection
    {
        return self::all()->where('visibility', '!=', 'hidden')->values();
    }

    /** @return Collection<int, ProfileField> what this person may change on an existing account: an admin everything, others (their own) what the settings page offers */
    public static function editableBy(User $user): Collection
    {
        return $user->isAdmin() ? self::all() : self::own()->where('locked', false)->values();
    }

    /** @return Collection<int, ProfileField> fields on the page where people make their own account */
    public static function signup(): Collection
    {
        return self::own()->where('on_signup', true)->values();
    }

    /**
     * What this viewer may read on the person's profile. Fields without an answer are left out.
     *
     * @return list<array{label: string, value: string}>
     */
    public static function shownOn(User $person, User $viewer): array
    {
        $values = self::answers($person);

        return self::all()
            ->filter(fn (ProfileField $field) => $field->visibility === 'everyone'
                || $viewer->managesSite()
                || ($field->visibility === 'user' && $viewer->is($person)))
            ->filter(fn (ProfileField $field) => filled($values[$field->shortname] ?? null))
            ->map(fn (ProfileField $field) => ['label' => $field->name, 'value' => match ($field->type) {
                'checkbox' => __('Yes'),
                'date' => Carbon::parse($values[$field->shortname])->format('j M Y'),
                default => $values[$field->shortname],
            }])
            ->values()
            ->all();
    }

    /** @return array<string, string> */
    public static function answers(User $person): array
    {
        return $person->profileValues()->with('field:id,shortname')->get()
            ->mapWithKeys(fn ($value) => [$value->field->shortname => $value->value])
            ->all();
    }

    /**
     * Answers ready for a form: every field has a key, tick boxes are true or false. The default fills in for no answer.
     *
     * @param  Collection<int, ProfileField>  $fields
     * @return array<string, string|bool>
     */
    public static function forForm(?User $person, Collection $fields): array
    {
        $values = $person ? self::answers($person) : [];

        return $fields->mapWithKeys(function (ProfileField $field) use ($values) {
            $value = $values[$field->shortname] ?? (string) $field->default_value;

            return [$field->shortname => $field->type === 'checkbox' ? $value === '1' : $value];
        })->all();
    }

    /**
     * @param  Collection<int, ProfileField>  $fields
     * @param  bool  $strict  whether required fields must be filled in; site staff may leave them for the person
     * @param  User|null  $person  whose answers these are, so their own answer does not count as already used
     * @return array<string, list<mixed>>
     */
    public static function rules(Collection $fields, bool $strict, ?User $person = null, string $prefix = 'custom.'): array
    {
        return $fields->mapWithKeys(fn (ProfileField $field) => [$prefix.$field->shortname => [
            match (true) {
                ! $strict || ! $field->required => 'nullable',
                $field->type === 'checkbox' => 'accepted',
                default => 'required',
            },
            ...match ($field->type) {
                'checkbox' => ['boolean'],
                'menu' => [Rule::in($field->options ?? [])],
                'date' => ['date_format:Y-m-d'],
                'textarea' => ['string', 'max:5000'],
                default => ['string', 'max:255'],
            },
            ...($field->unique_values ? [self::unused($field, $person)] : []),
        ]])->all();
    }

    /** shortcut: two people who save the same answer in the same moment both get it, add a database index if that ever matters */
    private static function unused(ProfileField $field, ?User $person): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) use ($field, $person): void {
            $used = is_string($value) && $field->values()->where('value', trim($value))
                ->when($person, fn (Builder $values) => $values->where('user_id', '!=', $person->id))
                ->exists();

            if ($used) {
                $fail(__('Somebody else already has this answer.'));
            }
        };
    }

    /**
     * Field names for error messages.
     *
     * @param  Collection<int, ProfileField>  $fields
     * @return array<string, string>
     */
    public static function labels(Collection $fields, string $prefix = 'custom.'): array
    {
        return $fields->mapWithKeys(fn (ProfileField $field) => [$prefix.$field->shortname => $field->name])->all();
    }

    /**
     * Saves only the given fields. Validate with rules() first.
     *
     * @param  Collection<int, ProfileField>  $fields
     * @param  array<string, mixed>  $answers
     */
    public static function save(User $person, Collection $fields, array $answers): void
    {
        foreach ($fields as $field) {
            if (! array_key_exists($field->shortname, $answers)) {
                continue;
            }

            $answer = $answers[$field->shortname];
            $answer = $field->type === 'checkbox' ? ($answer ? '1' : '') : trim((string) $answer);

            $answer === ''
                ? $field->values()->where('user_id', $person->id)->delete()
                : $field->values()->updateOrCreate(['user_id' => $person->id], ['value' => $answer]);
        }
    }

    /** True while this person still has to fill in a required field that they can edit. */
    public static function missingFor(User $person): bool
    {
        return ProfileField::where('required', true)
            ->where('locked', false)
            ->where('visibility', '!=', 'hidden')
            ->whereDoesntHave('values', fn (Builder $values) => $values->where('user_id', $person->id))
            ->exists();
    }
}
