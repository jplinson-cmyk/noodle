<?php

use Addons\Appointments\Livewire\BookingList;
use Illuminate\Support\Facades\Route;

Route::livewire('activities/{activity}/list', BookingList::class)->whereNumber('activity')->name('list');
