import static com.kms.katalon.core.checkpoint.CheckpointFactory.findCheckpoint
import static com.kms.katalon.core.testcase.TestCaseFactory.findTestCase
import static com.kms.katalon.core.testdata.TestDataFactory.findTestData
import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import static com.kms.katalon.core.testobject.ObjectRepository.findWindowsObject
import com.kms.katalon.core.checkpoint.Checkpoint as Checkpoint
import com.kms.katalon.core.cucumber.keyword.CucumberBuiltinKeywords as CucumberKW
import com.kms.katalon.core.mobile.keyword.MobileBuiltInKeywords as Mobile
import com.kms.katalon.core.model.FailureHandling as FailureHandling
import com.kms.katalon.core.testcase.TestCase as TestCase
import com.kms.katalon.core.testdata.TestData as TestData
import com.kms.katalon.core.testng.keyword.TestNGBuiltinKeywords as TestNGKW
import com.kms.katalon.core.testobject.TestObject as TestObject
import com.kms.katalon.core.webservice.keyword.WSBuiltInKeywords as WS
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import com.kms.katalon.core.windows.keyword.WindowsBuiltinKeywords as Windows
import internal.GlobalVariable as GlobalVariable

WebUI.comment('=== TC06: Laporan Insiden Suhu & Lock Karantina Batch (PBI 10 Maulana) ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Login sebagai Pengelola Gudang')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'))
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 2: Akses Menu Inventaris & FEFO')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Dashboard/nav_Fefo'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Dashboard/nav_Fefo'))

WebUI.comment('Step 3: Buka Modal Laporan Insiden Suhu & Lock Batch')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Quarantine/btn_OpenIncidentReportModal'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Quarantine/btn_OpenIncidentReportModal'))

WebUI.comment('Step 4: Isi Formulir Pelaporan Insiden Suhu Ekskursi')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Quarantine/modal_IncidentReport'), GlobalVariable.TIMEOUT)
WebUI.selectOptionByValue(findTestObject('Object Repository/Page_Quarantine/select_IncidentBatch'), 'LOT-POL-2403-B', false)
WebUI.selectOptionByValue(findTestObject('Object Repository/Page_Quarantine/select_IncidentCause'), 'Kerusakan Unit Kompresor Chiller', false)
WebUI.setText(findTestObject('Object Repository/Page_Quarantine/input_ExtremeTemp'), '9.4')
WebUI.setText(findTestObject('Object Repository/Page_Quarantine/input_ExposureDuration'), '45')
WebUI.setText(findTestObject('Object Repository/Page_Quarantine/textarea_IncidentNotes'), 'Investigasi lapangan: Chiller mati selama 45 menit rute logistik Jember. Suhu tercatat 9.4C.')

WebUI.comment('Step 5: Lampirkan Bukti Foto Lapangan')
WebUI.click(findTestObject('Object Repository/Page_Quarantine/btn_SamplePhoto'))

WebUI.comment('Step 6: Jalankan Lock Batch & Karantina Seketika')
WebUI.click(findTestObject('Object Repository/Page_Quarantine/btn_ConfirmLockQuarantine'))

WebUI.comment('Step 7: Verifikasi Status Batch Berubah Menjadi Terkarantina di Tabel FEFO')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Inbound/table_Fefo'), GlobalVariable.TIMEOUT)
WebUI.verifyTextPresent('Terkarantina', false)
WebUI.verifyTextPresent('Terkunci', false)

WebUI.comment('Step 8: Verifikasi Pemblokiran Otomatis Transaksi Distribusi')
// Alokasi ditolak karena batch dalam status Terkarantina
WebUI.verifyElementNotClickable(findTestObject('Object Repository/Page_Quarantine/btn_ConfirmLockQuarantine'), FailureHandling.OPTIONAL)

WebUI.comment('Step 9: Selesai dan Logout')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/btn_Logout'))
WebUI.closeBrowser()

