<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** An unanswered field has no row. A file or picture field holds the id of a file on the record. */
#[Unguarded]
class RecordValue extends Model
{
    /** @return BelongsTo<Record, $this> */
    public function record(): BelongsTo
    {
        return $this->belongsTo(Record::class);
    }

    /** @return BelongsTo<RecordField, $this> */
    public function field(): BelongsTo
    {
        return $this->belongsTo(RecordField::class, 'record_field_id');
    }
}
