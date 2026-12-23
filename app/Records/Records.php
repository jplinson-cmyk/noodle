<?php

namespace App\Records;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Files\FileStore;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Group;
use App\Models\Record;
use App\Models\RecordComment;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Models\RecordValue;
use App\Models\User;
use App\Support\Text;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Who may see which entries, and the only writer of entries and comments. Callers authorise first. */
final class Records
{
    /**
     * The entries this person may see. Every page and every action looks entries up through this.
     *
     * An entry without a group is for everyone. Students see their own entries always, others' once
     * they are approved and once they have added enough entries themselves.
     *
     * @return Builder<Record>
     */
    public static function visible(User $user, Activity $activity, ?int $groupId = null): Builder
    {
        $query = Record::query()->where('activity_id', $activity->id);
        $groups = Groups::visibleTo($user, $activity);

        if ($groupId !== null) {
            abort_unless(Groups::choices($user, $activity)->contains($groupId), 404);
            $query->where(fn (Builder $either) => $either->where('group_id', $groupId)->orWhereNull('group_id'));
        } elseif ($groups !== null) {
            $query->where(fn (Builder $either) => $either->whereNull('group_id')
                ->orWhereIn('group_id', $groups->modelKeys())->orWhere('user_id', $user->id));
        }

        if (! $user->canMark($activity->course)) {
            if (self::missingToView($user, $activity) > 0) {
                $query->where('user_id', $user->id);
            } elseif ($activity->recordSet->needs_approval) {
                $query->where(fn (Builder $either) => $either->where('is_approved', true)->orWhere('user_id', $user->id));
            }
        }

        return $query;
    }

    /** How many more entries this student must add before the others' entries open. */
    public static function missingToView(User $user, Activity $activity): int
    {
        $needed = $activity->recordSet->entries_to_view;

        return $needed === 0 || $user->canMark($activity->course) ? 0 : max(0, $needed - self::countBy($user, $activity));
    }

    /** How many more entries complete the activity for this student. */
    public static function missingToComplete(User $user, Activity $activity): int
    {
        return $activity->completion_rule === CompletionRule::Submitted && $user->learnsIn($activity->course)
            ? max(0, self::neededToComplete($activity) - self::countBy($user, $activity)) : 0;
    }

    public static function countBy(User $user, Activity $activity): int
    {
        return Record::where('activity_id', $activity->id)->where('user_id', $user->id)->count();
    }

    /**
     * The groups this person can add an entry for. Staff may also leave the group empty, which means everyone.
     *
     * @return Collection<int, Group>
     */
    public static function groupsToAddFor(User $user, Activity $activity): Collection
    {
        return match (true) {
            Groups::mode($activity) === 'none' => new Collection,
            $user->canMark($activity->course) => Groups::choices($user, $activity),
            default => Groups::mine($user, $activity),
        };
    }

    /** An approved entry stays as it is, unless the teacher allows changes. */
    public static function isChangeable(Record $record, RecordSet $set): bool
    {
        return ! $set->needs_approval || ! $record->is_approved || $set->edit_approved;
    }

    /**
     * @param  Builder<Record>  $query
     * @param  Collection<int, RecordField>  $fields
     * @param  array<string, mixed>  $filters  text to find in one field, by Fields::key()
     */
    public static function search(Builder $query, Collection $fields, string $text, array $filters = []): void
    {
        $fields = $fields->whereNotIn('type', Fields::FILES);

        if (trim($text) !== '') {
            $query->where(fn (Builder $either) => $either
                ->whereHas('values', fn (Builder $value) => Text::contains($value, 'value', trim($text))->whereIn('record_field_id', $fields->modelKeys()))
                ->orWhereHas('user', fn (Builder $user) => Text::contains($user, 'name', trim($text))));
        }

        foreach ($fields as $field) {
            $find = $filters[Fields::key($field)] ?? '';

            if (! is_string($find) || trim($find) === '') {
                continue;
            }

            $query->whereHas('values', fn (Builder $value) => (match (true) {
                in_array($field->type, Fields::SEVERAL, true) => Text::contains($value, 'value', json_encode($find, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)),
                in_array($field->type, ['menu', 'radio', 'date', 'number'], true) => $value->where('value', Fields::store($field, $find)),
                default => Text::contains($value, 'value', trim($find)),
            })->where('record_field_id', $field->id));
        }
    }

    /**
     * @param  Builder<Record>  $query
     * @param  Collection<int, RecordField>  $fields
     * @param  string  $by  a field id, "added", "changed" or "author"
     */
    public static function sort(Builder $query, Collection $fields, string $by, bool $descending): void
    {
        $direction = $descending ? 'desc' : 'asc';
        $field = ctype_digit($by) ? $fields->whereNotIn('type', Fields::FILES)->find((int) $by) : null;

        $query->orderBy(match (true) {
            $field !== null => RecordValue::query()
                // max() makes a row for an entry without an answer too, which counts as lowest in every database.
                ->selectRaw($field->type === 'number' ? 'COALESCE(MAX(CAST(value AS DECIMAL(30, 10))), -1000000000000000)' : "COALESCE(MAX(LOWER(value)), '')")
                ->whereColumn('record_id', 'records.id')->where('record_field_id', $field->id),
            $by === 'author' => User::query()->select('name')->whereColumn('users.id', 'records.user_id'),
            $by === 'changed' => 'records.updated_at',
            default => 'records.created_at',
        }, $direction)->orderBy('records.id', $direction);
    }

    /**
     * Adds an entry, or changes the given one.
     *
     * @param  array<string, mixed>  $values  checked answers, by Fields::key()
     * @param  array<string, UploadedFile>  $uploads  new files, by Fields::key()
     * @param  list<string>  $cleared  file fields to empty, by Fields::key()
     */
    public static function save(Activity $activity, User $by, array $values, array $uploads = [], array $cleared = [], ?int $groupId = null, ?Record $record = null): Record
    {
        $staff = $by->canMark($activity->course);

        $saved = DB::transaction(function () use ($activity, $by, $values, $uploads, $cleared, $groupId, $record, $staff) {
            // Locked, so two clicks at once cannot pass the limit.
            $set = RecordSet::lockForUpdate()->findOrFail($activity->id);

            if (! $record && ! $staff && $set->max_entries > 0 && self::countBy($by, $activity) >= $set->max_entries) {
                throw ValidationException::withMessages(['values' => __('You have added the most entries allowed here.')]);
            }

            $record ??= new Record(['activity_id' => $activity->id, 'user_id' => $by->id]);
            $record->group_id = $groupId;

            // A student's change to an approved entry has to be approved again.
            if (! $staff || ! $record->exists) {
                $record->is_approved = $staff || ! $set->needs_approval;
            }

            $record->updated_at = now();
            $record->save();
            self::write($record, $set->fields, $values, $uploads, $cleared, $by);

            return $record;
        });

        self::settle($activity, $saved->user);

        return $saved;
    }

    public static function approve(Record $record, bool $approved): void
    {
        // Approving is not a change of the entry itself.
        Record::withoutTimestamps(fn () => $record->update(['is_approved' => $approved]));
    }

    public static function remove(Record $record): void
    {
        DB::transaction(function () use ($record) {
            $record->delete();
            Audit::log('record.removed', $record, $record->activity->course, ['user_id' => $record->user_id]);
        });

        self::settle($record->activity, $record->user);
    }

    public static function comment(Record $record, User $by, string $body): RecordComment
    {
        return $record->comments()->create(['user_id' => $by->id, 'body' => $body]);
    }

    /** Deletes every entry for good, for "Reset course". */
    public static function erase(Activity $activity): void
    {
        Record::withTrashed()->where('activity_id', $activity->id)->with('files')->chunkById(200, function (Collection $records) {
            $records->pluck('files')->flatten()->each(FileStore::delete(...));
            RecordValue::whereIn('record_id', $records->modelKeys())->delete();
            RecordComment::withTrashed()->whereIn('record_id', $records->modelKeys())->forceDelete();
            Record::withTrashed()->whereKey($records->modelKeys())->forceDelete();
        });
    }

    /** @return list<int> people with enough entries for the "submitted" completion rule */
    public static function finished(Activity $activity): array
    {
        return Record::where('activity_id', $activity->id)->groupBy('user_id')
            ->havingRaw('COUNT(*) >= ?', [self::neededToComplete($activity)])->pluck('user_id')->all();
    }

    private static function neededToComplete(Activity $activity): int
    {
        return max(1, $activity->recordSet->entries_to_complete);
    }

    private static function settle(Activity $activity, User $author): void
    {
        if ($activity->completion_rule === CompletionRule::Submitted) {
            self::countBy($author, $activity) >= self::neededToComplete($activity)
                ? Completion::record($activity, $author, 'submitted')
                : Completion::forget($activity, $author);
        }
    }

    /**
     * @param  Collection<int, RecordField>  $fields
     * @param  array<string, mixed>  $values
     * @param  array<string, UploadedFile>  $uploads
     * @param  list<string>  $cleared
     */
    private static function write(Record $record, Collection $fields, array $values, array $uploads, array $cleared, User $by): void
    {
        $old = $record->values()->pluck('value', 'record_field_id');

        foreach ($fields as $field) {
            $key = Fields::key($field);

            if (in_array($field->type, Fields::FILES, true)) {
                if (! isset($uploads[$key]) && ! in_array($key, $cleared, true)) {
                    continue;
                }

                if ($file = $record->files()->find((int) $old->get($field->id))) {
                    FileStore::delete($file);
                }

                $value = isset($uploads[$key]) ? (string) FileStore::store($record, $uploads[$key], 'record', $by)->id : null;
            } elseif (array_key_exists($key, $values)) {
                $value = Fields::store($field, $values[$key]);
            } else {
                continue;
            }

            $value === null
                ? $record->values()->where('record_field_id', $field->id)->delete()
                : $record->values()->updateOrCreate(['record_field_id' => $field->id], ['value' => $value]);
        }
    }
}
