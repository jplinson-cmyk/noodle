<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Models\DataRequest;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Only the person the data is about gets it, not even an admin: it holds their private files and messages. */
final class DownloadPersonalData
{
    public function __invoke(int $request): StreamedResponse
    {
        $copy = DataRequest::where('user_id', Auth::id())->findOrFail($request);
        abort_unless($copy->canDownload() && Storage::disk('local')->exists($copy->path), 404);

        Audit::log('data_request.downloaded', $copy);

        return Storage::disk('local')->download($copy->path, 'my-data-'.$copy->completed_at->format('Y-m-d').'.zip', [
            'Cache-Control' => 'private, no-store',
        ]);
    }
}
