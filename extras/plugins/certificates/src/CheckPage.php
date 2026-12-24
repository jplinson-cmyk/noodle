<?php

namespace Addons\Certificates;

use Addons\Certificates\Models\Issued;
use Illuminate\Http\Response;
use Illuminate\Support\Str;

/** Open to everybody, so it says no more than whether the code is real, and for whom, which course and what day. */
class CheckPage
{
    public function show(string $code): Response
    {
        // People type it over with spaces or small letters.
        $issued = Issued::where('code', preg_replace('/[^A-Z0-9]/', '', Str::upper($code)))->first();

        return response()->view('certificates::check', ['issued' => $issued], $issued ? 200 : 404)
            ->header('X-Robots-Tag', 'noindex'); // names do not belong in a search engine
    }
}
