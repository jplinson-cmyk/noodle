<?php

namespace Addons\Certificates;

use Addons\Certificates\Models\Issued;
use App\Groups\Groups;
use Illuminate\Contracts\View\View;
use Illuminate\Http\Request;

/** One certificate on one sheet, for its owner and for staff who may see this student. */
class PrintPage
{
    public function show(Request $request, Issued $issued): View
    {
        $reader = $request->user();
        $course = $issued->activity->course; // null when it was deleted: the owner keeps the certificate

        abort_unless($issued->prints() && ($reader->id === $issued->user_id
            || ($course && $reader->can('viewReports', $course) && Groups::reaches($reader, $issued->user, $issued->activity))), 404);

        return view('certificates::print', ['issued' => $issued, 'certificate' => $issued->certificate]);
    }
}
