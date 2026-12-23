<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Models\DataRequest;
use App\Models\User;
use App\People\Accounts;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

/** The only writer of data requests. Callers authorise first. */
final class DataRequests
{
    /** How long a finished copy can be downloaded. */
    public const DAYS = 7;

    /** @throws ValidationException when the same request is still open */
    public static function open(User $person, string $type, User $by, ?string $note): DataRequest
    {
        if (DataRequest::where('user_id', $person->id)->where('type', $type)->whereIn('status', ['pending', 'processing'])->exists()) {
            throw ValidationException::withMessages(['type' => __('This request is already waiting for an answer.')]);
        }

        return DB::transaction(function () use ($person, $type, $by, $note) {
            $request = DataRequest::create(['user_id' => $person->id, 'type' => $type, 'requested_by' => $by->id, 'note' => $note]);
            Audit::log('data_request.created', $request, data: ['type' => $type]);

            return $request;
        });
    }

    /** Also starts a copy again that failed or never finished. */
    public static function approve(DataRequest $request, User $by): void
    {
        DB::transaction(function () use ($request, $by) {
            if (! self::take($request, $by, 'processing')) {
                return;
            }

            Audit::log('data_request.approved', $request, data: ['type' => $request->type]);

            if ($request->type === 'erase') {
                Accounts::erase($request->user);
                $request->update(['status' => 'complete', 'completed_at' => now()]);
            } else {
                ExportPersonalData::dispatch($request)->afterCommit();
            }
        });
    }

    public static function reject(DataRequest $request, User $by): void
    {
        DB::transaction(function () use ($request, $by) {
            if (self::take($request, $by, 'rejected')) {
                $request->update(['completed_at' => now()]);
                Audit::log('data_request.rejected', $request, data: ['type' => $request->type]);
            }
        });
    }

    /** Deletes copies that are too old to download. */
    public static function expire(): void
    {
        DataRequest::where('status', 'complete')->whereNotNull('path')->where('completed_at', '<', now()->subDays(self::DAYS))->get()
            ->each(function (DataRequest $request) {
                Storage::disk('local')->delete($request->path);
                $request->update(['status' => 'expired', 'path' => null]);
            });
    }

    /** Only one of two admins who click at the same moment gets the request. */
    private static function take(DataRequest $request, User $by, string $status): bool
    {
        $taken = DataRequest::whereKey($request->id)->answerable()
            ->update(['status' => $status, 'handled_by' => $by->id, 'completed_at' => null]) === 1;
        $request->refresh();

        return $taken;
    }
}
