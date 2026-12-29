#import <CoreLocation/CoreLocation.h>
#import <dispatch/dispatch.h>
#include <node_api.h>

static const int64_t IIPARK_LOCATION_TIMEOUT_SECS = 30;

// Keep the request inside the signed app so macOS grants access to IIPark.
@interface IIParkLocationRequest : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, strong) dispatch_source_t timeoutTimer;
@property(nonatomic) napi_threadsafe_function completion;
@property(nonatomic) napi_deferred deferred;
@property(nonatomic) CLLocationCoordinate2D point;
@property(nonatomic) const char *error;
@end

@implementation IIParkLocationRequest
- (void)dealloc {
    if (_timeoutTimer) {
        dispatch_source_cancel(_timeoutTimer);
        _timeoutTimer = nil;
    }
    _manager.delegate = nil;
    _manager = nil;
}

- (void)finish:(const char *)error {
    if (!_completion) return;
    if (_timeoutTimer) {
        dispatch_source_cancel(_timeoutTimer);
        _timeoutTimer = nil;
    }
    _manager.delegate = nil;
    _manager = nil;
    _error = error;
    napi_call_threadsafe_function(_completion, NULL, napi_tsfn_nonblocking);
    napi_release_threadsafe_function(_completion, napi_tsfn_release);
    _completion = NULL;
}

// Core Location calls this once at creation and again after the user decides.
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    switch (manager.authorizationStatus) {
        case kCLAuthorizationStatusNotDetermined:
            [manager requestWhenInUseAuthorization];
            break;
        case kCLAuthorizationStatusAuthorized:
            [manager requestLocation];
            break;
        default:
            [self finish:"denied"];
    }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    CLLocation *location = locations.lastObject;
    if (!location || location.horizontalAccuracy < 0 || !CLLocationCoordinate2DIsValid(location.coordinate)) {
        [self finish:"unavailable"];
        return;
    }
    _point = location.coordinate;
    [self finish:NULL];
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    [self finish:error.code == kCLErrorDenied ? "denied" : "unavailable"];
}
@end

// Deliver on the Node event loop, outside the Core Location delegate callback.
static void resolveLocation(napi_env env, napi_value callback, void *context, void *data) {
    if (!env) return;
    IIParkLocationRequest *request = (__bridge IIParkLocationRequest *)context;
    napi_value result;
    if (request.error) {
        napi_create_string_utf8(env, request.error, NAPI_AUTO_LENGTH, &result);
    } else {
        napi_value latitude, longitude;
        napi_create_object(env, &result);
        napi_create_double(env, round(request.point.latitude * 100) / 100, &latitude);
        napi_create_double(env, round(request.point.longitude * 100) / 100, &longitude);
        napi_set_named_property(env, result, "latitude", latitude);
        napi_set_named_property(env, result, "longitude", longitude);
    }
    napi_resolve_deferred(env, request.deferred, result);
}

static void releaseRequest(napi_env env, void *data, void *hint) {
    CFBridgingRelease(data);
}

static napi_value locate(napi_env env, napi_callback_info info) {
    IIParkLocationRequest *request = [IIParkLocationRequest new];
    napi_value promise, name;
    napi_deferred deferred;
    napi_threadsafe_function completion;
    napi_create_promise(env, &deferred, &promise);
    napi_create_string_utf8(env, "IIParkLocation", NAPI_AUTO_LENGTH, &name);
    void *context = (__bridge_retained void *)request;
    if (napi_create_threadsafe_function(env, NULL, NULL, name, 1, 1, context, releaseRequest,
                                        context, resolveLocation, &completion) != napi_ok) {
        CFBridgingRelease(context);
        napi_throw_error(env, NULL, "Cannot start Core Location");
        return NULL;
    }
    napi_unref_threadsafe_function(env, completion);
    request.deferred = deferred;
    request.completion = completion;

    // Bound Core Location request lifetime so disabled Location Services or an
    // unanswered prompt never permanently wedges APP_LOCATE.
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    if (timer) {
        __weak IIParkLocationRequest *weakRequest = request;
        dispatch_source_set_timer(
            timer,
            dispatch_time(DISPATCH_TIME_NOW, IIPARK_LOCATION_TIMEOUT_SECS * NSEC_PER_SEC),
            DISPATCH_TIME_FOREVER,
            1 * NSEC_PER_SEC
        );
        dispatch_source_set_event_handler(timer, ^{
            IIParkLocationRequest *strongRequest = weakRequest;
            if (strongRequest) {
                [strongRequest finish:"unavailable"];
            }
        });
        request.timeoutTimer = timer;
        dispatch_resume(timer);
    }

    request.manager = [CLLocationManager new];
    request.manager.desiredAccuracy = kCLLocationAccuracyKilometer;
    request.manager.delegate = request;
    return promise;
}

NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "locate", NAPI_AUTO_LENGTH, locate, NULL, &fn);
    return fn;
}
