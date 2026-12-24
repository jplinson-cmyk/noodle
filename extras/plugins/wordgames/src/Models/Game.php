<?php

namespace Addons\Wordgames\Models;

use Addons\Wordgames\Kind;
use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The settings of a word game. */
#[Unguarded]
class Game extends Model
{
    protected $table = 'wordgames_games';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['game' => 'guess', 'words_per_round' => 5, 'max_rounds' => 0, 'is_practice' => false];

    protected function casts(): array
    {
        return ['game' => Kind::class, 'is_practice' => 'boolean'];
    }

    /** An activity that came back from "Deleted items" may have no row any more. */
    public static function for(Activity $activity): self
    {
        return self::firstOrNew(['activity_id' => $activity->id]);
    }
}
