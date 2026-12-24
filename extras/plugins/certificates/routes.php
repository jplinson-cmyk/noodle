<?php

use Addons\Certificates\CheckPage;
use Addons\Certificates\Livewire\IssuedList;
use Addons\Certificates\Livewire\Mine;
use Addons\Certificates\PrintPage;
use Illuminate\Support\Facades\Route;

Route::livewire('mine', Mine::class)->name('mine');
Route::livewire('activities/{activity}/issued', IssuedList::class)->name('issued');
Route::get('{issued}/print', [PrintPage::class, 'show'])->whereNumber('issued')->name('print');

// For anybody who holds a certificate and wants to know whether it is real.
Route::get('check/{code}', [CheckPage::class, 'show'])
    ->withoutMiddleware(['auth', 'verified', 'active'])->middleware('throttle:30,1')->name('check');
