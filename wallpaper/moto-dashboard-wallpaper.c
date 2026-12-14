/*
 * OpenMonitorMobile CodeNomad Dashboard Wallpaper
 *
 * Renders the local dashboard as a Wayland layer-shell surface using
 * GTK3 + WebKitGTK. Default layer is BOTTOM, intentionally above Phosh's
 * own BACKGROUND surface but below normal application windows.
 *
 * The surface is click-through and never requests keyboard focus.
 */

#include <gtk/gtk.h>
#include <gtk-layer-shell.h>
#include <webkit2/webkit2.h>
#include <string.h>

typedef struct {
    GtkWidget *window;
    WebKitWebView *webview;
    gchar *url;
    gboolean retry_pending;
} AppState;

static gboolean reload_after_failure(gpointer user_data)
{
    AppState *state = user_data;
    state->retry_pending = FALSE;

    if (state->webview != NULL) {
        webkit_web_view_load_uri(state->webview, state->url);
    }

    return G_SOURCE_REMOVE;
}

static gboolean on_load_failed(
    WebKitWebView *web_view,
    WebKitLoadEvent load_event,
    const gchar *failing_uri,
    GError *error,
    gpointer user_data)
{
    (void) web_view;
    (void) load_event;
    (void) failing_uri;

    AppState *state = user_data;

    g_warning("Dashboard load failed: %s", error != NULL ? error->message : "unknown error");

    if (!state->retry_pending) {
        state->retry_pending = TRUE;
        g_timeout_add_seconds(3, reload_after_failure, state);
    }

    /* Keep the current black WebView rather than showing a GTK error page. */
    return TRUE;
}

static gboolean on_context_menu(
    WebKitWebView *web_view,
    WebKitContextMenu *context_menu,
    GdkEvent *event,
    WebKitHitTestResult *hit_test_result,
    gpointer user_data)
{
    (void) web_view;
    (void) context_menu;
    (void) event;
    (void) hit_test_result;
    (void) user_data;
    return TRUE;
}

/*
 * A wallpaper must never steal taps from Phosh or apps.
 * An empty GDK input region makes the whole layer surface click-through.
 */
static void make_click_through(GtkWidget *widget, gpointer user_data)
{
    (void) user_data;

    GdkWindow *gdk_window = gtk_widget_get_window(widget);
    if (gdk_window == NULL) {
        return;
    }

    cairo_region_t *empty_region = cairo_region_create();
    gdk_window_input_shape_combine_region(gdk_window, empty_region, 0, 0);
    cairo_region_destroy(empty_region);
}

static GtkLayerShellLayer parse_layer(const gchar *value)
{
    if (value != NULL && g_ascii_strcasecmp(value, "background") == 0) {
        return GTK_LAYER_SHELL_LAYER_BACKGROUND;
    }

    /*
     * BOTTOM is the useful default on Phosh:
     * Phosh draws its own static wallpaper on BACKGROUND, so another
     * BACKGROUND client can end up below it. BOTTOM stays behind normal
     * app windows while remaining visible above the static background.
     */
    return GTK_LAYER_SHELL_LAYER_BOTTOM;
}

static void activate(GtkApplication *app, gpointer user_data)
{
    AppState *state = user_data;

    GtkWidget *window = gtk_application_window_new(app);
    state->window = window;

    gtk_window_set_title(GTK_WINDOW(window), "OpenMonitorMobile Dashboard Wallpaper");
    gtk_window_set_decorated(GTK_WINDOW(window), FALSE);
    gtk_window_set_resizable(GTK_WINDOW(window), TRUE);
    gtk_window_set_accept_focus(GTK_WINDOW(window), FALSE);
    gtk_window_set_focus_on_map(GTK_WINDOW(window), FALSE);
    gtk_window_set_skip_taskbar_hint(GTK_WINDOW(window), TRUE);
    gtk_window_set_skip_pager_hint(GTK_WINDOW(window), TRUE);

    gtk_widget_set_can_focus(window, FALSE);

    gtk_layer_init_for_window(GTK_WINDOW(window));
    gtk_layer_set_namespace(GTK_WINDOW(window), "moto-dashboard-wallpaper");

    const gchar *layer_env = g_getenv("MOTO_WALLPAPER_LAYER");
    gtk_layer_set_layer(GTK_WINDOW(window), parse_layer(layer_env));

    gtk_layer_set_anchor(GTK_WINDOW(window), GTK_LAYER_SHELL_EDGE_TOP, TRUE);
    gtk_layer_set_anchor(GTK_WINDOW(window), GTK_LAYER_SHELL_EDGE_BOTTOM, TRUE);
    gtk_layer_set_anchor(GTK_WINDOW(window), GTK_LAYER_SHELL_EDGE_LEFT, TRUE);
    gtk_layer_set_anchor(GTK_WINDOW(window), GTK_LAYER_SHELL_EDGE_RIGHT, TRUE);

    /* Do not reserve screen space. */
    gtk_layer_set_exclusive_zone(GTK_WINDOW(window), 0);

    /* Never request keyboard focus. */
    gtk_layer_set_keyboard_mode(
        GTK_WINDOW(window),
        GTK_LAYER_SHELL_KEYBOARD_MODE_NONE
    );

    GdkDisplay *display = gtk_widget_get_display(window);
    if (display != NULL) {
        GdkMonitor *monitor = gdk_display_get_primary_monitor(display);
        if (monitor == NULL && gdk_display_get_n_monitors(display) > 0) {
            monitor = gdk_display_get_monitor(display, 0);
        }
        if (monitor != NULL) {
            gtk_layer_set_monitor(GTK_WINDOW(window), monitor);
        }
    }

    WebKitSettings *settings = webkit_settings_new();
    webkit_settings_set_enable_developer_extras(settings, FALSE);
    webkit_settings_set_enable_write_console_messages_to_stdout(settings, FALSE);
    webkit_settings_set_javascript_can_open_windows_automatically(settings, FALSE);
    webkit_settings_set_enable_page_cache(settings, TRUE);

    WebKitWebView *webview = WEBKIT_WEB_VIEW(
        webkit_web_view_new_with_settings(settings)
    );
    state->webview = webview;
    g_object_unref(settings);

    gtk_widget_set_can_focus(GTK_WIDGET(webview), FALSE);

    GdkRGBA black = { 0.0, 0.0, 0.0, 1.0 };
    webkit_web_view_set_background_color(webview, &black);

    g_signal_connect(
        webview,
        "load-failed",
        G_CALLBACK(on_load_failed),
        state
    );
    g_signal_connect(
        webview,
        "context-menu",
        G_CALLBACK(on_context_menu),
        state
    );

    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(webview));

    /*
     * The input region can only be changed after GDK created the native
     * Wayland window.
     */
    g_signal_connect(
        window,
        "realize",
        G_CALLBACK(make_click_through),
        NULL
    );

    gtk_widget_show_all(window);
    webkit_web_view_load_uri(webview, state->url);
}

static void print_usage(const gchar *argv0)
{
    g_print(
        "Usage: %s [--url URL] [--layer bottom|background]\n"
        "\n"
        "URL: supplied by the configuration-aware launcher or --url.\n"
        "Default layer: bottom\n"
        "\n"
        "Environment:\n"
        "  MOTO_WALLPAPER_URL\n"
        "  MOTO_WALLPAPER_LAYER=bottom|background\n",
        argv0
    );
}

int main(int argc, char **argv)
{
    const gchar *url = g_getenv("MOTO_WALLPAPER_URL");
    const gchar *layer_override = NULL;

    for (int i = 1; i < argc; i++) {
        if (g_strcmp0(argv[i], "--help") == 0 || g_strcmp0(argv[i], "-h") == 0) {
            print_usage(argv[0]);
            return 0;
        }

        if (g_strcmp0(argv[i], "--url") == 0 && i + 1 < argc) {
            url = argv[++i];
            continue;
        }

        if (g_strcmp0(argv[i], "--layer") == 0 && i + 1 < argc) {
            layer_override = argv[++i];
            continue;
        }

        g_printerr("Unknown or incomplete argument: %s\n", argv[i]);
        print_usage(argv[0]);
        return 2;
    }

    if (url == NULL || *url == '\0') {
        g_printerr("Dashboard URL is required. Start via the installed launcher or pass --url.\n");
        return 2;
    }

    if (layer_override != NULL) {
        if (
            g_ascii_strcasecmp(layer_override, "bottom") != 0 &&
            g_ascii_strcasecmp(layer_override, "background") != 0
        ) {
            g_printerr("--layer must be 'bottom' or 'background'\n");
            return 2;
        }

        g_setenv("MOTO_WALLPAPER_LAYER", layer_override, TRUE);
    }

    if (!gtk_layer_is_supported()) {
        g_printerr(
            "gtk-layer-shell is not supported by the current compositor/session.\n"
            "This program must run inside the Phosh/phoc Wayland session.\n"
        );
        return 3;
    }

    AppState state = {
        .window = NULL,
        .webview = NULL,
        .url = g_strdup(url),
        .retry_pending = FALSE,
    };

    GtkApplication *app = gtk_application_new(
        "local.openmonitormobile.codenomad.wallpaper",
        G_APPLICATION_DEFAULT_FLAGS
    );

    g_signal_connect(app, "activate", G_CALLBACK(activate), &state);

    /*
     * Do not pass our custom --url/--layer arguments to GtkApplication.
     * GTK only needs argv[0].
     */
    char *gtk_argv[] = { argv[0], NULL };
    int gtk_argc = 1;
    int result = g_application_run(
        G_APPLICATION(app),
        gtk_argc,
        gtk_argv
    );

    g_object_unref(app);
    g_free(state.url);

    return result;
}
