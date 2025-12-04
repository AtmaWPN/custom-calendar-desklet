const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const Lang = imports.lang;
const Mainloop = imports.mainloop;
const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Tweener = imports.ui.tweener;
const Util = imports.misc.util;
const Settings = imports.ui.settings;

class CinnamonPhotoFrameDesklet extends Desklet.Desklet {
    constructor(metadata, desklet_id) {
        super(metadata, desklet_id);

        this.metadata = metadata;
        this.update_id = 0;

        this.settings = new Settings.DeskletSettings(this, this.metadata.uuid, this.instance_id);
        this.settings.bind('directory', 'dir', this.on_setting_changed);
        this.settings.bind('height', 'height', this.on_setting_changed);
        this.settings.bind('width', 'width', this.on_setting_changed);

        this.dir_monitor_id = 0;
        this.dir_monitor = null;
        this.dir_file = null;

        this.setHeader(_('Calendar'));
        this._setup_dir_monitor();
        this.setup_display();
    }

    on_setting_changed() {
        if (this.update_id != 0) {
            Mainloop.source_remove(this.update_id);
        }
        this.update_id = 0;
        this._setup_dir_monitor();
        if (this.currentImage) {
            this.currentImage.destroy();
        }
        this._photoFrame.destroy();
        this.setup_display();
    }

    _setup_dir_monitor() {
        if (this.dir_monitor_id != 0 && this.dir_monitor) {
            this.dir_monitor.disconnect(this.dir_monitor_id);
            this.dir_monitor_id = 0;
        }

        /* The widget used to choose the folder the images are drawn from
           was changed to use a URI instead of a path. This check is just
           to ensure that people upgrading cinnamon versions will get the
           existing path converted to a proper URI */
        if (this.dir.indexOf('://') === -1) {
            let file = Gio.file_new_for_path(this.dir);
            this.dir = file.get_uri();
        }

        if (this.dir === ' ') {
            let file = Gio.file_new_for_path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES));
            this.dir = file.get_uri();
        }

        this.dir_file = Gio.file_new_for_uri(this.dir);
        this.dir_monitor = this.dir_file.monitor_directory(0, null);
        this.dir_monitor_id = this.dir_monitor.connect('changed', Lang.bind(this, this.on_setting_changed));
    }

    on_desklet_removed() {
        if (this.dir_monitor_id && this.dir_monitor) {
            this.dir_monitor.disconnect(this.dir_monitor_id);
            this.dir_monitor_id = null;
        }

        if (this.update_id != 0) {
            Mainloop.source_remove(this.update_id);
            this.update_id = 0;
        }
    }

    _scan_dir(dir) {
        let dir_file = Gio.file_new_for_uri(dir);
        let fileEnum = dir_file.enumerate_children('standard::type,standard::name,standard::is-hidden', Gio.FileQueryInfoFlags.NONE, null);

        let info;
        while ((info = fileEnum.next_file(null)) != null) {
            if (info.get_is_hidden()) {
                continue;
            }

            let fileType = info.get_file_type();
            let fileName = dir + '/' + info.get_name();
            global.log("nextFile:", fileName);
            if (fileType != Gio.FileType.DIRECTORY) {
                this._images.push(fileName);
            } else {
                this._scan_dir(fileName);
            }
        }
        this._images.sort();
        this._images.shift();
        global.log(this._images);

        const month = (new Date()).getMonth()
        global.log("month:", month)
        for (let i = 0; i < month; i++) {
            const image1 = this._images.shift()
            const image2 = this._images.shift()
            this._images.push(image1)
            this._images.push(image2)
        }

        this.image_path = this._images.shift();
        this.calendar_path = this._images.shift();

        global.log(JSON.stringify(this._images));

        fileEnum.close(null);
    }

    setup_display() {
        this._photoFrame = new St.BoxLayout({style_class: 'photoframe-box', vertical: true, x_align: St.Align.START});

        this._calendar = new St.Button();
        this._calendar.connect('clicked', Lang.bind(this, this._next_month));
        this._calendar.set_size(this.width, this.height);
        this._image = new St.Button();
        this._image.connect('clicked', Lang.bind(this, this._last_month));
        this._image.set_size(this.width, this.height);

        this._images = [];
        this._photoFrame.add_actor(this._image);
        this._photoFrame.add_actor(this._calendar);
        this.setContent(this._photoFrame);

        if (this.dir_file.query_exists(null)) {
            this._scan_dir(this.dir);

            this.updateInProgress = false;
            this.currentImage = null;

            this.update_id = 0;
            this._update();
        }
    }

    _size_pic(image) {
        image.disconnect(image._notif_id);

        let height, width;
        let imageRatio = image.width / image.height;
        let frameRatio = this.width / this.height;

        if (imageRatio > frameRatio) {
            width = this.width;
            height = this.width / imageRatio;
        } else {
            height = this.height;
            width = this.height * imageRatio;
        }

        image.set_size(width, height);
    }

    _next_month() {
        if (this.updateInProgress) {
            return;
        }
        this.updateInProgress = true;

        this._images.push(this.image_path);
        this._images.push(this.calendar_path);
        this.image_path = this._images.shift();
        this.calendar_path = this._images.shift();

        global.log("images", JSON.stringify(this._images.map((it) => it.split(" ").pop().split("-").pop().split(".")[0])))

        this._update()
    }

    _last_month() {
        if (this.updateInProgress) {
            return;
        }
        this.updateInProgress = true;

        this._images.unshift(this.calendar_path);
        this._images.unshift(this.image_path);
        this.calendar_path = this._images.pop();
        this.image_path = this._images.pop();

        global.log("images", JSON.stringify(this._images.map((it) => it.split(" ").pop().split("-").pop().split(".")[0])))

        this._update()
    }

    _update() {
        if (!this.calendar_path || !this.image_path) {
            this.updateInProgress = false;
            return;
        }

        let image = this._loadImage(this.image_path);
        let calendar = this._loadImage(this.calendar_path);

        if (image == null || calendar == null) {
            this.updateInProgress = false;
            return;
        }

        let old_image = this.currentImage;
        this.currentImage = image;
        this.currentImage.path = this.image_path;
        this._image.set_child(this.currentImage);

        if (old_image) {
            old_image.destroy();
        }

        let old_calendar = this.currentCalendar;
        this.currentCalendar = calendar;
        this.currentCalendar.path = this.calendar_path;
        this._calendar.set_child(this.currentCalendar);

        if (old_calendar) {
            old_calendar.destroy();
        }

        this.updateInProgress = false;
    }

    _loadImage(filePath) {
        try {
            let image = St.TextureCache.get_default().load_uri_async(filePath, -1, -1);

            image._notif_id = image.connect('notify::size', Lang.bind(this, this._size_pic));

            return image;
        } catch (x) {
            // Probably a non-image is in the folder
            return null;
        }
    }
}

function main(metadata, desklet_id) {
    return new CinnamonPhotoFrameDesklet(metadata, desklet_id);
}
