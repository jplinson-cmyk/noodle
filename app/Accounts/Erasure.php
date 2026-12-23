<?php

namespace App\Accounts;

use App\Models\AuditEvent;
use App\Models\DataRequest;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Notifications\DatabaseNotification;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Finishes what Accounts::erase() starts, for the data this module keeps. App\Personal\PersonalData does the profile and private files.
 * It listens to the account itself, so no way of erasing somebody can miss it.
 */
final class Erasure
{
    public static function listen(): void
    {
        User::updating(function (User $user): void {
            if ($user->isDirty('erased_at') && $user->erased_at !== null) {
                $user->forceFill([
                    'two_factor_secret' => null,
                    'two_factor_recovery_codes' => null,
                    'two_factor_confirmed_at' => null,
                    'must_change_password' => false,
                ]);
            }
        });

        User::updated(function (User $user): void {
            if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
                self::finish($user);
            }
        });
    }

    private static function finish(User $user): void
    {
        $user->profileValues()->delete();
        $user->cohorts()->detach();

        // Setting a completion used to write the name itself into the log, where only the name can find it.
        AuditEvent::where('name', 'completion.changed')
            ->whereIn('course_id', $user->enrolments()->select('course_id'))
            ->where('data->student', $user->getOriginal('name'))
            ->eachById(fn (AuditEvent $event) => $event->update(['data' => ['student' => null] + $event->data]));

        // Where they signed in from. That they did stays in the log.
        AuditEvent::where(fn (Builder $either) => $either->where('user_id', $user->id)
            ->orWhere(fn (Builder $failed) => $failed->where('subject_type', $user->getMorphClass())->where('subject_id', $user->id)))
            ->whereNotNull('ip_address')->update(['ip_address' => null]);

        // Notices other people got about them have the name in their text.
        DatabaseNotification::where(function (Builder $any) use ($user): void {
            foreach (['sender_id', 'about_id'] as $key) {
                $any->orWhereLike('data', "%\"{$key}\":{$user->id},%")->orWhereLike('data', "%\"{$key}\":{$user->id}}%");
            }
        })->delete();

        self::forgetFailedJobs($user);

        foreach (DataRequest::where('user_id', $user->id)->get() as $request) {
            $path = $request->path;
            $request->update(['note' => null, 'path' => null, 'status' => $path === null ? $request->status : 'expired']);

            if ($path !== null) {
                DB::afterCommit(fn () => Storage::disk('local')->delete($path));
            }
        }
    }

    /** Only the address and the number of the account are sure signs. A name alone could be somebody else's. */
    private static function forgetFailedJobs(User $user): void
    {
        $address = '/(?<![\w.%+-])'.preg_quote($user->getOriginal('email'), '/').'(?!\.?[\w-])/i';
        $account = '/"'.preg_quote(User::class, '/')."\";s:2:\"id\";(?:i:{$user->id};|a:\d+:\{(?:i:\d+;i:\d+;)*i:\d+;i:{$user->id};)/";

        foreach (DB::table('failed_jobs')->select('id', 'payload', 'exception')->lazyById(200) as $job) {
            // Read as text too: in the stored form the n of a line break sticks to the address after it.
            $command = json_decode($job->payload, true)['data']['command'] ?? '';

            if (preg_match($address, "{$job->payload} {$command} {$job->exception}") || preg_match($account, $command)) {
                DB::table('failed_jobs')->delete($job->id);
            }
        }
    }
}
