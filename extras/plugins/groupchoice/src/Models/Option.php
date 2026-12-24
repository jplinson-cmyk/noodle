<?php

namespace Addons\Groupchoice\Models;

use App\Models\Group;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** A group that can be chosen in one activity. No number of places means no limit. Read them with Choices::options(), which counts the people. */
#[Unguarded]
class Option extends Model
{
    protected $table = 'groupchoice_options';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['places' => 'integer'];
    }

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }

    public function isFull(): bool
    {
        return $this->places !== null && $this->group->taken >= $this->places;
    }
}
