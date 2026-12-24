<?php

use Addons\Wordgames\Livewire\Scores;
use Illuminate\Support\Facades\Route;

Route::livewire('activities/{activity}/scores', Scores::class)->whereNumber('activity')->name('scores');
