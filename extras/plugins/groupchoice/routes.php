<?php

use Addons\Groupchoice\Livewire\Members;
use Illuminate\Support\Facades\Route;

Route::livewire('activities/{activity}/members', Members::class)->name('members');
