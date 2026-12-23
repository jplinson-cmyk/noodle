<?php

namespace App\Glossary;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\GlossaryComment;
use App\Models\GlossaryEntry;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** The only writer of glossary entries. Callers authorise and validate first. */
final class Entries
{
    /** How long an author may change an entry when "Always allow editing" is off. */
    public const EDIT_MINUTES = 30;

    /** What this person may read: approved entries and their own. Staff read all of them. */
    public static function visibleTo(Activity $activity, User $user): Builder
    {
        $query = GlossaryEntry::where('activity_id', $activity->id);

        return $user->canMark($activity->course) ? $query : $query->where(
            fn (Builder $either) => $either->where('is_approved', true)->orWhere('user_id', $user->id)
        );
    }

    /**
     * @param  array{concept: string, definition: string, aliases: list<string>, categories: list<int>, is_linked: bool, is_case_sensitive: bool, is_whole_word: bool}  $values
     * @param  list<UploadedFile>  $files
     */
    public static function save(Activity $activity, User $user, ?GlossaryEntry $entry, array $values, array $files = []): GlossaryEntry
    {
        $entry = DB::transaction(function () use ($activity, $user, $entry, $values, $files) {
            $entry ??= new GlossaryEntry(['activity_id' => $activity->id, 'user_id' => $user->id]);

            $entry->fill([
                'concept' => $values['concept'],
                'sort_key' => self::sortKey($values['concept']),
                'definition' => $values['definition'],
                // A student's change goes back for approval, and never brings back an entry that staff took down.
                'is_approved' => $user->canMark($activity->course)
                    || ($activity->glossary->approves_by_default && ($entry->is_approved ?? true)),
                'is_linked' => $values['is_linked'],
                'is_case_sensitive' => $values['is_case_sensitive'],
                'is_whole_word' => $values['is_whole_word'],
            ])->save();

            $entry->aliases()->delete();
            $entry->aliases()->createMany(array_map(fn (string $name) => ['name' => $name], $values['aliases']));
            $entry->categories()->sync($values['categories']);

            foreach ($files as $file) {
                FileStore::store($entry, $file, 'work', $user);
            }

            return $entry;
        });

        Completion::record($activity, $entry->user, 'submitted');

        return $entry;
    }

    /** Whether another entry already has this term, as its concept or as a keyword. Capitals do not matter. */
    public static function exists(Activity $activity, string $concept, ?int $except): bool
    {
        // The database cannot compare accented letters without case everywhere, so it narrows down and PHP decides.
        return GlossaryEntry::where('activity_id', $activity->id)
            ->when($except, fn (Builder $query) => $query->whereKeyNot($except))
            ->where(fn (Builder $either) => $either
                ->where('sort_key', self::sortKey($concept))
                ->orWhereHas('aliases', fn (Builder $alias) => $alias->whereIn('name', [$concept, Str::lower($concept), Str::ucfirst($concept), Str::upper($concept)])))
            ->with('aliases')
            ->get()
            ->contains(fn (GlossaryEntry $entry) => $entry->aliases->pluck('name')->push($entry->concept)
                ->contains(fn (string $name) => Str::lower($name) === Str::lower($concept)));
    }

    public static function approve(GlossaryEntry $entry, bool $approved): void
    {
        $entry->update(['is_approved' => $approved]);
    }

    public static function delete(GlossaryEntry $entry): void
    {
        DB::transaction(function () use ($entry) {
            $entry->delete();
            Audit::log('glossary.entry_deleted', $entry, $entry->activity->course, ['concept' => $entry->concept]);

            if (! GlossaryEntry::where('activity_id', $entry->activity_id)->where('user_id', $entry->user_id)->exists()
                && $entry->activity->completion_rule->value === 'submitted') {
                Completion::forget($entry->activity, $entry->user);
            }
        });
    }

    public static function comment(GlossaryEntry $entry, User $user, string $body): GlossaryComment
    {
        return $entry->comments()->create(['user_id' => $user->id, 'body' => $body]);
    }

    /** "A" to "Z", or null for anything else ("Special"). */
    public static function letter(string $sortKey): ?string
    {
        $first = Str::upper(Str::substr($sortKey, 0, 1));

        return preg_match('/^[A-Z]$/', $first) ? $first : null;
    }

    private static function sortKey(string $concept): string
    {
        return Str::limit(Str::lower(Str::ascii(Str::squish($concept))) ?: Str::lower($concept), 200, '');
    }
}
