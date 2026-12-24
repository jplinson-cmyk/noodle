<?php

use Addons\Wordgames\Models\Game;
use Addons\Wordgames\Models\Play;
use Addons\Wordgames\Models\Word;
use Addons\Wordgames\Plays;
use Addons\Wordgames\WordgamesType;
use App\Models\User;

// Nothing is returned here: a returned false would stop the listeners of the core.
User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Play::where('user_id', $user->id)->delete();
    }
});

return [
    'activity_types' => [WordgamesType::class],
    'content_tables' => [
        'wordgames_games' => ['activities', 'activity_id', Game::class],
        'wordgames_words' => ['activities', 'activity_id', Word::class],
    ],
    'people_tables' => ['wordgames_plays' => ['activities', 'activity_id', Play::class]],
    'own_data' => [fn (User $user): array => ['wordgames' => Plays::ownData($user)]],
];
