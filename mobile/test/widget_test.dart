import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:markora_mobile/main.dart';

void main() {
  testWidgets('employee sign in requires all credentials', (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    await tester.pumpWidget(const MarkoraApp());
    await tester.pumpAndSettle();
    expect(find.text('Employee sign in'), findsOneWidget);
    await tester.tap(find.text('Sign in'));
    await tester.pump();
    expect(find.text('Check this field.'), findsNWidgets(3));
  });
}
